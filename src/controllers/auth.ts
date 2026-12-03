// Request handlers for logging in and out.
// Supports phone OTP, Firebase (phone or Google), and email with password. All of them end by issuing our own JWTs.

import type { Request, Response, NextFunction } from 'express';
import { issueTokens, rotateRefresh, logoutByToken, endAllSessions } from '../services/auth.js';
import { signLink, linkSubject, verifyLink } from '../lib/jwt.js';
import { sendAccountEmail } from '../services/email.js';
import { isBotPhone } from '../services/bot.js';
import { verifyAccess } from '../lib/jwt.js';
import { revokeSession } from '../lib/sessions.js';
import { disconnectSession } from '../sockets/index.js';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import ms from '../services/ms.js';
import { Unauthorized, BadRequest, AppError } from '../lib/errors.js';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';

// Settings for the refresh token cookie. In production the frontend is on another site,
// so the cookie must be secure and use sameSite "none". It is only sent to /auth routes.
const cookieOpts = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: (env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
  path: '/auth',
  maxAge: ms(env.REFRESH_TTL),
});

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

/**
 * POST /auth/logout: ends this login session everywhere, right now.
 * Step 1: delete the refresh tokens of the session, found from the refresh token (cookie or body)
 *         and/or the access token, so logout works even if one of them is missing.
 * Step 2: put the session on the logged-out list, so its access tokens stop working at once,
 *         and disconnect its live sockets.
 * Step 3: delete the refresh cookie. A cookie is only removed when the delete uses the same settings it
 *         was set with (secure, sameSite, path), otherwise browsers keep it.
 */
export async function postLogout(req: Request, res: Response, next: NextFunction) {
  try {
    const sessions = new Set<string>();
    const rt = req.cookies?.rt ?? (req.body as { refreshToken?: string } | undefined)?.refreshToken;
    if (rt) {
      const family = await logoutByToken(rt);
      if (family) sessions.add(family);
    }
    const bearer = req.headers.authorization;
    if (bearer?.startsWith('Bearer ')) {
      try {
        const access = verifyAccess(bearer.slice(7));
        if (access.sid) {
          sessions.add(access.sid);
          await prisma.refreshToken.deleteMany({ where: { userId: access.sub, family: access.sid } });
        }
      } catch {
        // An expired access token is fine here: the refresh token above already ended the session.
      }
    }
    for (const sid of sessions) {
      revokeSession(sid);
      disconnectSession(sid);
    }
    const { maxAge: _maxAge, ...clearOpts } = cookieOpts();
    res.clearCookie('rt', clearOpts);
    res.status(204).send();
  } catch (e) {
    next(e);
  }
}

/**
 * POST /auth/email/signup: signs up with email and password.
 * This only uses our own database, with no Firebase. It creates the account but does not sign in.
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
    void sendVerifyEmail(user);
    // No session yet: the app shows "Signed up" and asks the person to sign in with what they just typed.
    res.status(201).json({ user: { id: user.id, name: user.name }, isNewUser: true });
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
    const isNewUser = await markLogin(user);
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

/** Saves this sign in. Returns true when it is the person's first one (they get "You're in", not "Welcome back"). */
async function markLogin(user: { id: string; lastLoginAt: Date | null }) {
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  return !user.lastLoginAt;
}

// Google's token checker. It downloads and caches Google's public keys.
const googleClient = new OAuth2Client();

/**
 * POST /auth/google: Continue with Google.
 * Step 1: check the ID token Google gave the browser: Google's signature, that it was made for OUR client id,
 *         that it has not expired, and that Google has verified the email.
 * Step 2: find the account. A Google user who signed in before is found by their Google id. Someone who first
 *         signed up with email and password using the same address is linked to that same account (Google has
 *         verified they own it). Otherwise a new account is created with their Google name.
 * Step 3: start a normal session, exactly like email sign in, so logout and refresh work the same way.
 */
export async function postGoogleSignin(req: Request, res: Response, next: NextFunction) {
  try {
    if (!env.GOOGLE_CLIENT_ID) throw new AppError('NOT_CONFIGURED', 'Google sign in is not set up yet', 503);
    const { credential } = req.body as { credential: string };
    let payload;
    try {
      const ticket = await googleClient.verifyIdToken({
        idToken: credential,
        audience: env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch {
      throw Unauthorized('Google sign in failed. Please try again.');
    }
    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      throw Unauthorized('Your Google account email is not verified.');
    }
    const email = payload.email.toLowerCase().trim();
    const googlePhone = `google:${payload.sub}`;
    const name = (payload.name || payload.given_name || email.split('@')[0] || 'Friend').trim().slice(0, 80);

    let user =
      (await prisma.user.findUnique({ where: { phone: googlePhone } })) ??
      (await prisma.user.findUnique({ where: { email } }));
    let isNewUser = !user;
    if (!user) {
      user = await prisma.user.create({
        data: { phone: googlePhone, email, name, gender: 'unspecified', dob: new Date('2000-01-01'), emailVerified: true },
      });
    } else if (!user.emailVerified) {
      // Account takeover guard: someone could have signed up with this address before its real owner.
      // Google just proved this person owns the email, so we remove the unproven password and log out
      // every other session. Only the real owner keeps access.
      await endAllSessions(user.id);
      user = await prisma.user.update({ where: { id: user.id }, data: { password: null, emailVerified: true } });
    }
    isNewUser = (await markLogin(user)) || isNewUser;
    const { access, refresh } = await issueTokens(user.id);
    res.cookie('rt', refresh, cookieOpts());
    res.json({
      accessToken: access,
      refreshToken: refresh,
      user: { id: user.id, name: user.name, role: user.role, plan: user.plan },
      firstName: (payload.given_name || user.name.split(' ')[0] || 'friend').trim(),
      isNewUser,
    });
  } catch (e) {
    next(e);
  }
}

/** Emails a "confirm your email" link to a new email sign up. Never throws. */
export async function sendVerifyEmail(user: { id: string; email: string | null; name: string }) {
  if (!user.email) return false;
  return sendAccountEmail(user.email, 'verify', user.name, signLink(user.id, 'verify', user.email, '3d'));
}

/**
 * POST /auth/password/forgot: emails a reset link if the account exists.
 * It always answers 204, so nobody can use it to find out which emails have accounts.
 */
export async function postForgotPassword(req: Request, res: Response, next: NextFunction) {
  try {
    const email = (req.body as { email: string }).email.toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email } });
    if (user && !isBotPhone(user.phone)) {
      void sendAccountEmail(email, 'reset', user.name, signLink(user.id, 'reset', user.password ?? 'none', '30m'));
    }
    res.status(204).send();
  } catch (e) {
    next(e);
  }
}

/** Loads the user a link token points to, or throws one plain error for every kind of bad link. */
async function userFromLink(token: string) {
  const id = linkSubject(token);
  const user = id ? await prisma.user.findUnique({ where: { id } }) : null;
  if (!user) throw BadRequest('This link is invalid or has expired. Ask for a new one.');
  return user;
}

/**
 * POST /auth/password/reset: sets a new password from the emailed link.
 * The link is tied to the old password, so it works once. Every session is logged out after,
 * and the email counts as confirmed, because only its owner could open the link.
 */
export async function postResetPassword(req: Request, res: Response, next: NextFunction) {
  try {
    const { token, password } = req.body as { token: string; password: string };
    const user = await userFromLink(token);
    try {
      verifyLink(token, 'reset', user.password ?? 'none');
    } catch {
      throw BadRequest('This link is invalid or has expired. Ask for a new one.');
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { password: await bcrypt.hash(password, 12), emailVerified: true },
    });
    await endAllSessions(user.id);
    res.status(204).send();
  } catch (e) {
    next(e);
  }
}

/** POST /auth/email/verify: confirms an email from the emailed link. */
export async function postVerifyEmail(req: Request, res: Response, next: NextFunction) {
  try {
    const { token } = req.body as { token: string };
    const user = await userFromLink(token);
    try {
      verifyLink(token, 'verify', user.email ?? '');
    } catch {
      throw BadRequest('This link is invalid or has expired. Ask for a new one.');
    }
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: true } });
    res.status(204).send();
  } catch (e) {
    next(e);
  }
}
