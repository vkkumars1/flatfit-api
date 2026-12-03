// Builds the Express app: security middleware, logging, body parsing, API docs and all routers.
// server.ts starts it, and the tests use it directly.

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import YAML from 'yaml';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFound } from './middleware/notFound.js';
import { globalLimiter } from './middleware/rateLimiters.js';
import { requireAuth } from './middleware/requireAuth.js';
import { requireRole } from './middleware/requireRole.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { meRouter } from './routes/me.js';
import { discoverRouter } from './routes/discover.js';
import { swipesRouter } from './routes/swipes.js';
import { matchesRouter } from './routes/matches.js';
import { agreementRouter } from './routes/agreement.js';
import { listingsRouter } from './routes/listings.js';
import { safetyRouter } from './routes/safety.js';
import { adminRouter } from './routes/admin.js';
import { paymentsRouter } from './routes/payments.js';
import { pushRouter } from './routes/push.js';

/**
 * Creates the Express app with all middleware and routes, in order.
 * Tests call this directly so they do not need to open a real port.
 */
export function buildApp() {
  const app = express();
  // We run behind one proxy (the host), so trust it for the real client IP.
  app.set('trust proxy', 1);

  // Step 1: security headers, CORS, cookies and request logging.
  app.use(helmet());
  const allowedOrigins =
    env.NODE_ENV === 'production' ? env.FRONTEND_ORIGIN : [...env.FRONTEND_ORIGIN, 'http://localhost:3000'];
  app.use(cors({ origin: allowedOrigins, credentials: true }));
  app.use(cookieParser());
  app.use(
    pinoHttp({
      logger,
      customProps: () => ({}),
      serializers: {
        req: (req: any) => ({ id: req.id, method: req.method, url: req.url }),
      },
    }),
  );

  // Step 2: body parsing and rate limits.
  // Parse JSON once for every route. We also keep the exact raw bytes, because Razorpay signs the raw
  // webhook body and the signature must be checked on those bytes, not on re-serialised JSON.
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf;
      },
    }),
  );
  app.use(globalLimiter);

  // Step 3: API docs at /docs, built from docs/openapi.yaml. If the file is missing we just log a warning.
  try {
    const openapi = YAML.parse(readFileSync(resolve('docs/openapi.yaml'), 'utf8'));
    app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi));
  } catch (e) {
    logger.warn({ err: e }, 'openapi.yaml not loaded');
  }

  // Step 4: public routes. No login needed (see Security Checklist #2 in the spec).
  app.use(healthRouter);
  app.use('/auth', authRouter);
  app.use('/payments', paymentsRouter); // These routes add auth themselves. The webhook stays open for Razorpay.

  // Listings need a logged-in user for every route (see listings.ts).
  app.use('/listings', listingsRouter);

  // Step 5: protected routes. requireAuth is added where each router is mounted (Security Checklist #2).
  app.use('/me', requireAuth, meRouter);
  app.use('/push', requireAuth, pushRouter);
  app.use('/discover', requireAuth, discoverRouter);
  app.use('/swipes', requireAuth, swipesRouter);
  app.use('/matches', requireAuth, matchesRouter);
  app.use(requireAuth, agreementRouter);
  app.use(requireAuth, safetyRouter);

  // The admin area needs both a login and the ADMIN role.
  app.use('/admin', requireAuth, requireRole('ADMIN'), adminRouter);

  // Step 6: 404 for unknown routes, then the shared error handler last.
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
