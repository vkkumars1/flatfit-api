// Zod schemas for the admin routes.

import { z } from 'zod';
/** Body for approving or rejecting a selfie verification. */
export const verificationReviewSchema = z.object({ status: z.enum(['approved', 'rejected']) });
