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

/**
 * Link tokens for emails: "verify" (confirm this email) and "reset" (set a new password).
 * The signing key mixes in a fingerprint (the email, or the current password hash), so a reset link
 * stops working once the password changes, and a verify link only fits the address it was sent to.
 */
export type LinkPurpose = 'verify' | 'reset';
const linkKey = (purpose: LinkPurpose, fingerprint: string) => `${env.JWT_ACCESS_SECRET}:${purpose}:${fingerprint}`;

export function signLink(sub: string, purpose: LinkPurpose, fingerprint: string, expiresIn: string): string {
  return jwt.sign({ sub, purpose }, linkKey(purpose, fingerprint), { expiresIn: expiresIn as any });
}

/** Reads the user id without trusting it, so the caller can load the fingerprint and then verify. */
export function linkSubject(token: string): string | null {
  const p = jwt.decode(token) as { sub?: string } | null;
  return typeof p?.sub === 'string' ? p.sub : null;
}

/** Throws unless the token is valid for this purpose and fingerprint. */
export function verifyLink(token: string, purpose: LinkPurpose, fingerprint: string): void {
  const p = jwt.verify(token, linkKey(purpose, fingerprint)) as { purpose?: string };
  if (p.purpose !== purpose) throw new Error('wrong purpose');
}
