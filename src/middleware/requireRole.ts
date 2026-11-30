// Middleware that only lets users with a given role through.

import type { RequestHandler } from 'express';
import { Forbidden } from '../lib/errors.js';

/** Returns middleware that blocks the request with 403 unless req.user has this role. Use after requireAuth. */
export const requireRole =
  (role: 'ADMIN' | 'USER'): RequestHandler =>
  (req, _res, next) => {
    if ((req as any).user?.role !== role) return next(Forbidden('Forbidden'));
    next();
  };
