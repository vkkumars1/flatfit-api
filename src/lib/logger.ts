// The app-wide logger, built on pino.

import pino from 'pino';
import { env, IS_PROD } from '../config/env.js';

/** Shared logger. It prints readable logs in dev and structured JSON in prod for log tools. */
export const logger = pino({
  level: env.LOG_LEVEL,
  base: undefined,
  redact: {
    // Never let secrets, OTPs, phone numbers or tokens end up in the logs.
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      '*.password',
      '*.otp',
      '*.code',
      '*.codeHash',
      '*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.tokenHash',
      '*.phone',
    ],
    censor: '[redacted]',
  },
  transport: IS_PROD
    ? undefined
    : {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      },
});
