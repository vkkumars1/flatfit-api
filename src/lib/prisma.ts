// The single database client used by the whole backend.

import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

/**
 * The database URL with our connection settings applied.
 * Supabase's pooler URLs usually carry `connection_limit=1`, which suits serverless functions. This API is one
 * long-running server, and with a single connection every query from every user waits in one line: a slow
 * request (like loading the deck) made everyone else's swipes wait. Measured on the Supabase pooler, 12 queries
 * took 4.7 s with 1 connection and 1.7 s with 5. DB_POOL_SIZE (default 5) sets the size, and a longer
 * connect timeout rides out short network hiccups instead of failing the request.
 */
function tunedUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.searchParams.set('connection_limit', String(Number(process.env.DB_POOL_SIZE) || 5));
    url.searchParams.set('connect_timeout', '15');
    return url.toString();
  } catch {
    // Not a URL we can parse (should not happen). Use it exactly as given.
    return raw;
  }
}

/** One shared PrismaClient for the app. Using just one keeps the number of database connections under control. */
export const prisma = new PrismaClient({
  datasources: { db: { url: tunedUrl(env.DATABASE_URL) } },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  // A transaction may have to wait for a free connection at busy moments. Prisma's default is to give up
  // after 2 seconds, which made requests fail under load, so we allow more time.
  transactionOptions: { maxWait: 10_000, timeout: 15_000 },
});
