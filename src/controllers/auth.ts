// Request handlers for logging in and out.
// Supports phone OTP, Firebase (phone or Google), and email with password. All of them end by issuing our own JWTs.

import type { Request, Response, NextFunction } from 'express';
import { sendOtp, verifyOtp } from '../services/otp.js';
import { issueTokens, rotateRefresh, logoutByToken } from '../services/auth.js';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import ms from '../services/ms.js';
import { Unauthorized, BadRequest } from '../lib/errors.js';
import { getFirebaseAuth } from '../lib/firebase.js';
import bcrypt from 'bcryptjs';

// Settings for the refresh token cookie. In production the frontend is on another site,
// so the cookie must be secure and use sameSite "none". It is only sent to /auth routes.
const cookieOpts = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: (env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
  path: '/auth',
  maxAge: ms(env.REFRESH_TTL),
});

/** POST /auth/send-otp: sends a one-time code to the phone number. */
export async function postSendOtp(req: Request, res: Response, next: NextFunction) {
  try {
    const { phone } = req.body as { phone: string };
    const r = await sendOtp(phone);
    res.json({ ok: true, ...r });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /auth/verify-otp: checks the code, creates the user on first login, and returns tokens.
 * The refresh token is sent both as a cookie and in the body.
 */
export async function postVerifyOtp(req: Request, res: Response, next: NextFunction) {
  try {
    const { phone, otp } = req.body as { phone: string; otp: string };
    await verifyOtp(phone, otp);
    let user = await prisma.user.findUnique({ where: { phone } });
    let isNewUser = false;
    if (!user) {
      isNewUser = true;
      user = await prisma.user.create({
        data: { phone, name: 'New user', gender: 'unspecified', dob: new Date('2000-01-01') },
      });
    }
    const { access, refresh } = await issueTokens(user.id);
    res.cookie('rt', refresh, cookieOpts());
    res.json({
      accessToken: access,
      refreshToken: refresh,
      user: { id: user.id, name: user.name, role: user.role, plan: user.plan },
      isNewUser,
    });
  } catch (e) {
    next(e);
  }
}

/** POST /auth/refresh: swaps a refresh token for a new access token and a new refresh token. */
export async function postRefresh(req: Request, res: Response, next: NextFunction) {
  try {
    // Safari and mobile Chrome block the cross-site "rt" cookie (vercel.app to onrender.com),
    // so the client also keeps the refresh token and sends it in the body. The cookie still wins when present.
    const rt = req.cookies?.rt ?? (req.body as { refreshToken?: string } | undefined)?.refreshToken;
    if (!rt) throw Unauthorized('Missing refresh token');
    const { access, refresh, user } = await rotateRefresh(rt);
    res.cookie('rt', refresh, cookieOpts());
    res.json({
      accessToken: access,
      refreshToken: refresh,
      user: { id: user.id, name: user.name, role: user.role, plan: user.plan },
    });
  } catch (e) {
    next(e);
  }
}

/** POST /auth/logout: revokes the refresh token (from cookie or body) and clears the cookie. */
export async function postLogout(req: Request, res: Response, next: NextFunction) {
  try {
    const rt = req.cookies?.rt ?? (req.body as { refreshToken?: string } | undefined)?.refreshToken;
    if (rt) await logoutByToken(rt);
    res.clearCookie('rt', { path: '/auth' });
    res.status(204).send();
  } catch (e) {
    next(e);
  }
}

/**
 * POST /auth/firebase-verify: logs in with a Firebase ID token from phone or Google sign in.
 * Creates the user on first login and returns our own tokens.
 */
export async function postFirebaseVerify(req: Request, res: Response, next: NextFunction) {
  try {
    const { idToken } = req.body as { idToken: string };
    const auth = getFirebaseAuth();
    if (!auth) throw Unauthorized('Firebase not configured');
    let decoded;
    try {
      decoded = await auth.verifyIdToken(idToken);
    } catch {
      throw Unauthorized('Invalid Firebase token');
    }
    // Step 1: read the phone or email from the token. Google emails must be verified.
    const phone = decoded.phone_number;
    const email = decoded.email?.toLowerCase().trim();
    const firebaseUid = decoded.uid;
    if (email && !phone && decoded.email_verified !== true) {
      throw Unauthorized('Google email must be verified');
    }
    // Step 2: pick the key we store in the phone column.
    // Phone users use their number. Google users use "google:<uid>".
    let identityKey: string;
    let seedName = (decoded.name as string | undefined) ?? 'New user';
    if (phone) {
      identityKey = phone;
    } else if (email && firebaseUid) {
      identityKey = `google:${firebaseUid}`;
    } else {
      throw Unauthorized('Firebase token has no phone or email');
    }
    // Step 3: find the user by that key, or by email so a Google login joins an existing email account.
    let user = await prisma.user.findUnique({ where: { phone: identityKey } });
    if (!user && email) {
      user = await prisma.user.findUnique({ where: { email } });
    }
    // Step 4: create the user if needed, or fill in a missing email.
    let isNewUser = false;
    if (!user) {
      isNewUser = true;
      user = await prisma.user.create({
        data: {
          phone: identityKey,
          email: email ?? null,
          name: seedName,
          gender: 'unspecified',
          dob: new Date('2000-01-01'),
        },
      });
    } else if (email && !user.email) {
      user = await prisma.user.update({ where: { id: user.id }, data: { email } });
    }
    const { access, refresh } = await issueTokens(user.id);
    res.cookie('rt', refresh, cookieOpts());
    res.json({
      accessToken: access,
      refreshToken: refresh,
      user: { id: user.id, name: user.name, role: user.role, plan: user.plan },
      isNewUser,
    });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /auth/email/signup: signs up with email and password.
 * This only uses our own database, with no Firebase. It returns the same tokens and cookie as the other logins.
 * The phone column is required and unique, so we store "email:<address>" there.
 */
export async function postEmailSignup(req: Request, res: Response, next: NextFunction) {
  try {
    const { email, password, name } = req.body as { email: string; password: string; name?: string };
    const normEmail = email.toLowerCase().trim();
    const existing = await prisma.user.findUnique({ where: { email: normEmail } });
    if (existing) throw BadRequest('Email already registered, sign in instead');
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.user.create({
      data: {
        phone: `email:${normEmail}`,
        email: normEmail,
        password: passwordHash,
        name: (name && name.trim()) || 'New user',
        gender: 'unspecified',
        dob: new Date('2000-01-01'),
      },
    });
    const { access, refresh } = await issueTokens(user.id);
    res.cookie('rt', refresh, cookieOpts());
    res.json({
      accessToken: access,
      refreshToken: refresh,
      user: { id: user.id, name: user.name, role: user.role, plan: user.plan },
      isNewUser: true,
    });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /auth/email/signin: signs in with email and password.
 * bcrypt compares the password with the stored hash in constant time.
 * The error message is the same for a wrong email or a wrong password, so it does not reveal which accounts exist.
 */
export async function postEmailSignin(req: Request, res: Response, next: NextFunction) {
  try {
    const { email, password } = req.body as { email: string; password: string };
    const normEmail = email.toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email: normEmail } });
    if (!user || !user.password) throw Unauthorized('Invalid email or password');
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) throw Unauthorized('Invalid email or password');
    const { access, refresh } = await issueTokens(user.id);
    res.cookie('rt', refresh, cookieOpts());
    res.json({
      accessToken: access,
      refreshToken: refresh,
      user: { id: user.id, name: user.name, role: user.role, plan: user.plan },
      isNewUser: false,
    });
  } catch (e) {
    next(e);
  }
}
