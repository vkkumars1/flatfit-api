// Loads and checks environment variables with zod when the server starts.
// If a required value is missing or wrong, the process stops right away with a clear message.

import 'dotenv/config';
import { z } from 'zod';

/** The list of environment variables the server reads, with types and defaults. */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  // A comma-separated list of allowed frontend origins. Each one must be a clean origin with no path.
  FRONTEND_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .transform((value) => {
      const origins = value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
      return origins.map((origin) => {
        try {
          const parsed = new URL(origin);
          if (parsed.origin !== origin.replace(/\/$/, '')) throw new Error();
          return parsed.origin;
        } catch {
          throw new Error('FRONTEND_ORIGIN must be a comma-separated list of valid origins');
        }
      });
    }),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL required'),
  DIRECT_URL: z.string().min(1, 'DIRECT_URL required'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be >= 32 chars'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be >= 32 chars'),
  ACCESS_TTL: z.string().default('15m'),
  REFRESH_TTL: z.string().default('30d'), // Sliding window: every refresh makes a new token, so active users never get logged out.

  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_BUCKET: z.string().default('flatfit-public'),
  SUPABASE_PRIVATE_BUCKET: z.string().default('flatfit-private'),

  // Demo mode lets people log in with a fixed phone number and OTP.
  DEMO_MODE: z
    .union([z.literal('true'), z.literal('false')])
    .transform((v) => v === 'true')
    .default(false),

  // Razorpay keys are optional. Without them, payments run in mock mode.
  // Google OAuth Web Client ID, used to check "Continue with Google" tokens. Optional: without it the route is off.
  // It is public (Google shows it to every browser), so FlatFit's own id is the default.
  GOOGLE_CLIENT_ID: z
    .string()
    .optional()
    .transform((v) => v || '238176158151-dcb4vf28j0v0ku4jer1kgi8o7pgjleqp.apps.googleusercontent.com'),
  // Who sees demo flatmates: "all" (default, good for showing the project), or a comma list of emails.
  // With a list, everyone else is in real mode: only real people in the deck and no planned matches.
  DEMO_USERS: z.string().optional().default('all'),
  // Email notifications. Set one key: Brevo (free, needs only a verified sender address) or Resend.
  // With no key, emails are simply not sent. EMAIL_FROM is the sender, written as "Name <address>".
  BREVO_API_KEY: z.string().optional().default(''),
  RESEND_API_KEY: z.string().optional().default(''),
  EMAIL_FROM: z.string().optional().default('FlatFit <onboarding@resend.dev>'),
  RAZORPAY_KEY_ID: z.string().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().optional().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),
  // Live Razorpay keys (real money). The three keys above stay as the test keys.
  // Real payments switch on only when the live key id and secret are both set.
  RAZORPAY_LIVE_KEY_ID: z.string().optional().default(''),
  RAZORPAY_LIVE_KEY_SECRET: z.string().optional().default(''),
  RAZORPAY_LIVE_WEBHOOK_SECRET: z.string().optional().default(''),
  // Accounts that always pay with the test keys, even when live keys are set (comma list of emails).
  // The eight demo accounts from the README are always on this list.
  TEST_PAYMENT_USERS: z.string().optional().default(''),
  // Web push (phone notifications). Make a pair once with: npx web-push generate-vapid-keys
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),

  // Firebase keys are optional. Without them, phone login through Firebase is turned off.
  FIREBASE_PROJECT_ID: z.string().optional().default(''),
  FIREBASE_CLIENT_EMAIL: z.string().optional().default(''),
  FIREBASE_PRIVATE_KEY: z.string().optional().default(''),
});

// Check the environment once at startup. If anything is wrong, print every problem and stop.
const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('\n[env] Invalid environment variables:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

/** The checked and typed environment values. Import this instead of reading process.env. */
export const env = parsed.data;

/** Payments use "live" Razorpay only when all three keys are set. Otherwise they fall back to "mock". */
export const PAYMENTS_MODE: 'live' | 'mock' =
  env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET ? 'live' : 'mock';

/** Shortcuts for checking which environment we are running in. */
export const IS_PROD = env.NODE_ENV === 'production';
export const IS_TEST = env.NODE_ENV === 'test';
