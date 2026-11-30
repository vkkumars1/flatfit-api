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
