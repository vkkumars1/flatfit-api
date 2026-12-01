// Rate limiters that protect the API from brute force and spam.

import rateLimit from 'express-rate-limit';
import type { RequestHandler } from 'express';

// Each sensitive route gets its own limiter, to stop brute force and spam.

/** General limit for all routes: 100 requests per minute per IP. */
export const globalLimiter: RequestHandler = rateLimit({
  windowMs: 60_000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
});

/**
 * Creating accounts: 10 per 10 minutes per IP. This stops bulk sign ups, while a few people on the same
 * Wi-Fi (who share one IP) can still sign up together.
 */
export const signupLimiter: RequestHandler = rateLimit({
  windowMs: 10 * 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many sign ups from this network. Please try again in a few minutes.',
    },
  },
});

/**
 * Signing in: 10 attempts per 10 minutes for each email from each IP. This slows down password guessing
 * on one account, without one person's sign ins blocking someone else on the same network.
 */
export const signinLimiter: RequestHandler = rateLimit({
  windowMs: 10 * 60_000,
  limit: 10,
  keyGenerator: (req) =>
    `${String((req.body as { email?: string })?.email ?? '')
      .trim()
      .toLowerCase()}|${req.ip ?? ''}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many sign in attempts. Please wait a few minutes and try again.',
    },
  },
});

/** Continue with Google: 20 per 10 minutes per IP. Google already checks the person, this only stops floods. */
export const googleLimiter: RequestHandler = rateLimit({
  windowMs: 10 * 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many sign in attempts. Please wait a few minutes and try again.',
    },
  },
});

/** Sending chat messages: 30 per minute, counted per user (or IP if not logged in). */
export const messageLimiter: RequestHandler = rateLimit({
  windowMs: 60_000,
  limit: 30,
  keyGenerator: (req) => (req as any).user?.id ?? req.ip ?? 'anon',
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Slow down' } },
});
