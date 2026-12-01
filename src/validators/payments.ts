// Zod schemas for the payment routes.

import { z } from 'zod';

/** Body for creating a payment order for a paid plan. */
export const paymentOrderSchema = z.object({
  // VERIFIED = Swipe Pack, BOOST = Unlimited, BOOSTS_n = a pack of n boosts.
  plan: z.enum(['VERIFIED', 'BOOST', 'BOOSTS_2', 'BOOSTS_4', 'BOOSTS_8']),
});

/**
 * Body for checking a payment right after checkout.
 * The client calls this after the checkout callback, so the user sees the new plan at once
 * instead of waiting for Razorpay's webhook to arrive.
 */
export const paymentVerifySchema = z.object({
  orderId: z.string().min(1),
  paymentId: z.string().min(1),
  signature: z.string().min(1),
});
