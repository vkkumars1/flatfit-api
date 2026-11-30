// Middleware that checks request input against a zod schema.

import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

// Which part of the request to check.
type Where = 'body' | 'query' | 'params';
/**
 * Checks the body, query or params with a zod schema and replaces it with the parsed result.
 * This way bad input never reaches the services.
 */
export const validate =
  (schema: ZodType<any>, where: Where = 'body'): RequestHandler =>
  (req, _res, next) => {
    const result = schema.safeParse((req as any)[where]);
    if (!result.success) return next(result.error);
    (req as any)[where] = result.data;
    next();
  };
