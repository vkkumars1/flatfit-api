// Small in-memory cache shared by the whole server.
// We use it mainly to keep the discover deck fast between requests.

import NodeCache from 'node-cache';

/**
 * One shared cache instance. Entries live for 60 seconds.
 * A small in-memory cache keeps the busy discover list fast, so we do not need Redis.
 */
export const cache = new NodeCache({ stdTTL: 60, checkperiod: 120 });

/** Builds a cache key by joining the parts with ":", for example "discover:user1:2". */
export function cacheKey(...parts: (string | number)[]): string {
  return parts.join(':');
}

/**
 * Clears cached discover decks, either for one user or for everyone.
 * We clear everyone when a profile is created or changed, because it can show up in any deck.
 */
export function invalidateDiscover(userId?: string): void {
  const prefix = userId ? `discover:${userId}:` : 'discover:';
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.del(k);
}
