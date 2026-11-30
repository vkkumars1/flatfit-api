// Request handlers for logging in and out.
// Supports phone OTP, Firebase (phone or Google), and email with password. All of them end by issuing our own JWTs.

import type { Request, Response, NextFunction } from 'express';
import { issueTokens, rotateRefresh, logoutByToken } from '../services/auth.js';
import { verifyAccess } from '../lib/jwt.js';
import { revokeSession } from '../lib/sessions.js';
import { disconnectSession } from '../sockets/index.js';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import ms from '../services/ms.js';
import { Unauthorized, BadRequest } from '../lib/errors.js';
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
