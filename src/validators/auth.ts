// Zod schemas for the login and sign up routes.

import { z } from 'zod';

/** Body for signing up with email and password. Name is optional. */
export const emailSignupSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80).optional(),
});

/** Body for signing in with email and password. */
export const emailSigninSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(6).max(128),
});

/** Body for Continue with Google: the ID token (credential) Google gave the browser. */
export const googleSigninSchema = z.object({ credential: z.string().min(100).max(4096) });

/** Body for "forgot password". */
export const forgotSchema = z.object({ email: z.string().email().max(254) });
/** Body for setting a new password from the emailed link. */
export const resetSchema = z.object({ token: z.string().min(20).max(2048), password: z.string().min(6).max(128) });
/** Body for confirming an email from the emailed link. */
export const verifyEmailSchema = z.object({ token: z.string().min(20).max(2048) });
