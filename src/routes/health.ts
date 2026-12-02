// Health check route used by the host and by uptime monitors.

import { env } from '../config/env.js';
import { Router } from 'express';
import { prisma } from '../lib/prisma.js';

/** Route list for the health check. */
export const healthRouter = Router();

/**
 * GET /health reports if the server and database are up.
 * The SELECT 1 also pings Supabase, so the free plan database does not go to sleep.
 */
healthRouter.get('/health', async (_req, res) => {
  let db = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = true;
  } catch {
    db = false;
  }
  // "email" says which email service has a key (never the key itself), so a missing setting is easy to spot.
  const email = env.BREVO_API_KEY ? 'brevo' : env.RESEND_API_KEY ? 'resend' : 'off';
  res.json({ status: 'ok', db, email, time: new Date().toISOString() });
});
