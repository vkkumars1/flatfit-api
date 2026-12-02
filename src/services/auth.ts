// Login token logic: issuing tokens, rotating refresh tokens safely, and logging out.

import { prisma } from '../lib/prisma.js';
import { hash, verifyHash } from '../lib/hash.js';
import { signAccess, signRefresh, verifyRefresh } from '../lib/jwt.js';
import { Unauthorized } from '../lib/errors.js';
import { randomUUID } from 'node:crypto';
import ms from './ms.js';
import { env } from '../config/env.js';
import { revokeSession } from '../lib/sessions.js';
import { disconnectSession } from '../sockets/index.js';

/**
 * Creates a new access token and refresh token for a user.
 * Only a hash of the refresh token is saved. All refresh tokens from one login share a "family" id,
 * so we can revoke a whole login at once.
 */
export async function issueTokens(userId: string, familyId?: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw Unauthorized('User missing');
  const jti = randomUUID();
  const family = familyId ?? randomUUID();
  // The refresh token family doubles as the session id, so logout can end every token of this login.
  // A user's plan is FREE, VERIFIED or BOOST. The BOOSTS_n values only ever appear on payments.
  const access = signAccess({
    sub: user.id,
    role: user.role,
    plan: user.plan as 'FREE' | 'VERIFIED' | 'BOOST',
    sid: family,
  });
  const refresh = signRefresh({ sub: user.id, jti });
  const expiresAt = new Date(Date.now() + ms(env.REFRESH_TTL));
  await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: await hash(refresh), family, expiresAt },
  });
  return { access, refresh, user, family };
}

/**
 * Swaps an old refresh token for new tokens. Each refresh token can only be used once.
 * If an already used token shows up again, we treat it as stolen and log the user out everywhere.
 */
export async function rotateRefresh(oldToken: string) {
  let payload;
  try {
    payload = verifyRefresh(oldToken);
  } catch {
    throw Unauthorized('Invalid refresh');
  }
  // Step 1: find the active token that matches. We store hashes, so we have to compare one by one.
  const tokens = await prisma.refreshToken.findMany({ where: { userId: payload.sub, revokedAt: null } });
  let matched: any = null;
  for (const t of tokens) {
    if (await verifyHash(oldToken, t.tokenHash)) {
      matched = t;
      break;
    }
  }
  if (!matched) {
    // Step 2: no active match. Two tabs (or a hard refresh mid-request) can send the same token a moment apart.
    // A token used in the last 30 seconds is a harmless race, not theft, so we issue fresh tokens in the same family.
    const recent = await prisma.refreshToken.findMany({
      where: { userId: payload.sub, revokedAt: { gte: new Date(Date.now() - 30_000) } },
    });
    for (const t of recent) {
      if (await verifyHash(oldToken, t.tokenHash)) return issueTokens(payload.sub, t.family ?? undefined);
    }
    // Otherwise the token was reused, so we revoke all the user's tokens to kick an attacker out.
    await prisma.refreshToken.updateMany({ where: { userId: payload.sub }, data: { revokedAt: new Date() } });
    throw Unauthorized('Refresh reuse detected');
  }
  // Step 3: normal case. Revoke the old token and issue new ones in the same family.
  await prisma.refreshToken.update({ where: { id: matched.id }, data: { revokedAt: new Date() } });
  return issueTokens(payload.sub, matched.family);
}

/** Logs out the session that owns this refresh token. Errors are ignored, so logout always succeeds. */
export async function logoutByToken(oldToken: string): Promise<string | null> {
  try {
    const payload = verifyRefresh(oldToken);
    const tokens = await prisma.refreshToken.findMany({ where: { userId: payload.sub, revokedAt: null } });
    for (const token of tokens) {
      if (await verifyHash(oldToken, token.tokenHash)) {
        // We delete (not revoke) the tokens, so the 30 second "two tabs" grace in rotateRefresh can never bring back a logged-out session.
        await prisma.refreshToken.deleteMany({ where: { userId: payload.sub, family: token.family } });
        return token.family;
      }
    }
    // A valid but unknown refresh token is a replay, so we revoke the user's active sessions.
    await prisma.refreshToken.updateMany({
      where: { userId: payload.sub, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  } catch {
    // Ignore errors on purpose. A bad token on logout is not worth an error.
  }
  return null;
}

/**
 * Logs a user out on every device right now: deletes all refresh tokens, blocks every live access token
 * and closes their sockets. Used after a password reset, a Google takeover fix and account deletion.
 */
export async function endAllSessions(userId: string): Promise<void> {
  const rows = await prisma.refreshToken.findMany({ where: { userId }, select: { family: true } });
  await prisma.refreshToken.deleteMany({ where: { userId } });
  for (const sid of new Set(rows.map((r) => r.family).filter((f): f is string => !!f))) {
    revokeSession(sid);
    disconnectSession(sid);
  }
}
