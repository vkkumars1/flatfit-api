// Zod schemas for the login and sign up routes.

import { z } from 'zod';
/** Body for sending an OTP. The phone must be in E.164 format, like +919999999999. */
export const sendOtpSchema = z.object({ phone: z.string().regex(/^\+\d{10,15}$/, 'Phone must be E.164') });
/** Body for checking an OTP: the phone plus the 6-digit code. */
export const verifyOtpSchema = z.object({
  phone: z.string().regex(/^\+\d{10,15}$/),
  otp: z.string().regex(/^\d{6}$/),
});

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
/** Body for logging in with a Firebase ID token. */
export const firebaseVerifySchema = z.object({ idToken: z.string().min(10).max(4096) });
