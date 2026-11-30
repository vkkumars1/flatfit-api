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

/** Sending an OTP: 3 tries per 10 minutes, counted per phone number and IP. */
export const sendOtpLimiter: RequestHandler = rateLimit({
  windowMs: 10 * 60_000,
  limit: 3,
  keyGenerator: (req) => `${(req.body as any)?.phone ?? ''}|${req.ip ?? ''}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many OTP requests' } },
});

/** Checking an OTP: 10 tries per 10 minutes, counted per phone number and IP. */
export const verifyOtpLimiter: RequestHandler = rateLimit({
  windowMs: 10 * 60_000,
  limit: 10,
  keyGenerator: (req) => `${(req.body as any)?.phone ?? ''}|${req.ip ?? ''}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many OTP attempts' } },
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
