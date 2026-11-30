// Fallback for requests that do not match any route.

import type { RequestHandler } from 'express';

/** Replies with a 404 JSON error when no route matched. */
export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
};
