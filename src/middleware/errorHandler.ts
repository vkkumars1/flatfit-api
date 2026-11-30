// The last middleware in the chain. It turns any thrown error into a JSON error response.

import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';

/**
 * Sends every error back in one shape: { error: { code, message, details? } }.
 * One shape means the frontend can read errors the same way everywhere.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  // Bad input caught by a zod schema.
  if (err instanceof ZodError) {
    res
      .status(400)
      .json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: err.flatten() } });
    return;
  }
  // Errors we threw on purpose, with their own status code.
  if (err instanceof AppError) {
    res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
    return;
  }
  // A foreign key error or missing record means the client sent an id that does not exist. That is not a server fault.
  const prismaCode = (err as { code?: string })?.code;
  if (prismaCode === 'P2003' || prismaCode === 'P2025') {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Referenced record not found' } });
    return;
  }
  // Anything else is a real bug. Log it and hide the details in production.
  logger.error({ err }, 'unhandled error');
  const message =
    env.NODE_ENV === 'production' ? 'Internal server error' : String((err as Error)?.message ?? err);
  res.status(500).json({ error: { code: 'INTERNAL', message } });
};
