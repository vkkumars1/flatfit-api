// Logged-out sessions.
// Access tokens are short-lived JWTs that the server does not look up in the database, so on their own they
// would keep working until they expire (up to ACCESS_TTL). To make logout take effect at once, every access
// token carries its session id ("sid"), and logout puts that id on this list. requireAuth and the socket
// login both reject a session on the list.

import { env } from '../config/env.js';
import ms from '../services/ms.js';

// Session id -> time (ms) after which we can forget it, because every access token for it has expired.
const revoked = new Map<string, number>();

/** Ends a session right now. Its access tokens stop working on the next request. */
export function revokeSession(sid: string): void {
  const now = Date.now();
  // Forget sessions whose tokens have all expired, so the list stays small.
  for (const [id, until] of revoked) if (until < now) revoked.delete(id);
  // Keep it a minute longer than an access token lives, to cover clock differences.
  revoked.set(sid, now + ms(env.ACCESS_TTL) + 60_000);
}

/**
 * True when this session has been logged out.
 * A token without a session id is treated as ended too: every token we issue has one.
 * Note: the list lives in this server's memory. This API runs as a single instance on Render; with more
 * instances (or to survive restarts) the list should move to Redis or the database.
 */
export function isSessionRevoked(sid: string | undefined): boolean {
  return !sid || revoked.has(sid);
}
