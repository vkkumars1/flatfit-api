import NodeCache from 'node-cache';

// why: tiny in-memory cache keeps the hot discover list fast without Redis.
export const cache = new NodeCache({ stdTTL: 60, checkperiod: 120 });

export function cacheKey(...parts: (string | number)[]): string {
  return parts.join(':');
}

/** Drop discover decks: for one user, or everyone (a new/updated profile can appear in any deck). */
export function invalidateDiscover(userId?: string): void {
  const prefix = userId ? `discover:${userId}:` : 'discover:';
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.del(k);
}
