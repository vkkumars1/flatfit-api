// Login routes: email and password sign up and sign in, token refresh and logout.
// These are the only routes that work without a login, because they are how you log in.

import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { emailSignupSchema, emailSigninSchema } from '../validators/auth.js';
import { signupLimiter, signinLimiter } from '../middleware/rateLimiters.js';
import { postRefresh, postLogout, postEmailSignup, postEmailSignin } from '../controllers/auth.js';

/**
 * Route list. The rate limiters slow down password guessing on sign up and sign in.
 */
export const authRouter = Router();
authRouter.post('/email/signup', signupLimiter, validate(emailSignupSchema), postEmailSignup);
authRouter.post('/email/signin', signinLimiter, validate(emailSigninSchema), postEmailSignin);
authRouter.post('/refresh', postRefresh);
authRouter.post('/logout', postLogout);
