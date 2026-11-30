// Signs and checks the JSON Web Tokens used for login.
// Access tokens are short-lived. Refresh tokens last longer and are used to get new access tokens.

import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env.js';

/**
 * What we store inside an access token: user id, role, plan, and the session id (sid).
 * The sid lets logout end this exact session at once (see lib/sessions.ts).
 */
export type AccessPayload = {
  sub: string;
  role: 'USER' | 'ADMIN';
  plan: 'FREE' | 'VERIFIED' | 'BOOST';
  sid: string;
};
/** What we store inside a refresh token: user id and a unique token id (jti). */
export type RefreshPayload = { sub: string; jti: string };

/**
 * Signs a short-lived access token.
 * A short-lived access token plus a long-lived refresh token is the standard safe pattern.
 */
export function signAccess(p: AccessPayload): string {
  const opts: SignOptions = { expiresIn: env.ACCESS_TTL as any };
  return jwt.sign(p, env.JWT_ACCESS_SECRET, opts);
}

/** Signs a long-lived refresh token with its own secret. */
export function signRefresh(p: RefreshPayload): string {
  const opts: SignOptions = { expiresIn: env.REFRESH_TTL as any };
  return jwt.sign(p, env.JWT_REFRESH_SECRET, opts);
}

/** Checks an access token and returns its payload. Throws if it is invalid or expired. */
export function verifyAccess(token: string): AccessPayload {
  return jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessPayload;
}

/** Checks a refresh token and returns its payload. Throws if it is invalid or expired. */
export function verifyRefresh(token: string): RefreshPayload {
  return jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshPayload;
}
