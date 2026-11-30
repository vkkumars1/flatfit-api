// The single database client used by the whole backend.

import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

/** One shared PrismaClient for the app. Using just one avoids running out of database connections. */
export const prisma = new PrismaClient({
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});
