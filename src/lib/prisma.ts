// The single database client used by the whole backend.

import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

/**
 * One shared PrismaClient for the app. Using just one avoids running out of database connections.
 * Note: the Supabase pooler URL uses `connection_limit=1`. We tested larger pools and the pooler refused the
 * extra connections, so queries we start together still run one after another. Keep the query count low instead.
 */
export const prisma = new PrismaClient({
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});
