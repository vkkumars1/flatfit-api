// Razorpay helpers: plan prices, mock mode check, the client, webhook signature checks,
// and the one place where a paid order turns into swipes or an Unlimited plan.

import { env } from '../config/env.js';
import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { PLAN_GRANTS, nextPlanExpiry } from '../lib/limits.js';

/**
 * Prices in paise (Razorpay's smallest unit): Swipe Pack Rs 199, Unlimited Rs 299,
 * and boost packs of 2, 4 and 8 for Rs 49, Rs 89 and Rs 149.
 */
export const PLAN_PRICES = {
  VERIFIED: 19900,
  BOOST: 29900,
  BOOSTS_2: 4900,
  BOOSTS_4: 8900,
  BOOSTS_8: 14900,
} as const;

/** True when Razorpay keys are missing, so payments run in mock mode. */
export function isMockMode(): boolean {
  return !env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET;
}

// The Razorpay client, created on first use.
let rzp: any = null;

/**
 * Returns the Razorpay client, or null in mock mode.
 * The package is loaded only when needed, so mock mode never touches it.
 */
export async function getRazorpay() {
  if (isMockMode()) return null;
  if (!rzp) {
    const mod = await import('razorpay');
    const Razorpay = (mod as any).default ?? mod;
    rzp = new Razorpay({ key_id: env.RAZORPAY_KEY_ID!, key_secret: env.RAZORPAY_KEY_SECRET! });
  }
  return rzp;
}

/** Compares two hex strings in constant time. Different lengths simply mean "no match" (no exception). */
export function safeEqualHex(expected: string, given: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Checks the Razorpay webhook signature (HMAC SHA256 of the raw body). */
export function verifyWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
  if (!env.RAZORPAY_WEBHOOK_SECRET) return false;
  const expected = crypto
    .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody as any)
    .digest('hex');
  return safeEqualHex(expected, signature);
}

/** Checks the signature Razorpay gives the browser after checkout (HMAC SHA256 of "orderId|paymentId"). */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
  const expected = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET ?? '')
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return safeEqualHex(expected, signature);
}

/**
 * Marks an order as paid and gives the user what they bought. This is the only place that does it,
 * whether the confirmation comes from the browser, the webhook or mock mode.
 * - Swipe Pack (VERIFIED): +40 bonus swipes and the Verified badge.
 * - Unlimited (BOOST): unlimited swipes for 30 more days.
 * - Boost packs (BOOSTS_2 / 4 / 8): that many extra boosts.
 * It is safe to call twice for the same order: only the first call changes anything.
 */
export async function grantPurchase(orderId: string, paymentId: string) {
  return prisma.$transaction(async (tx) => {
    // Step 1: claim the order. The status check in the WHERE makes a second call a no-op.
    const claimed = await tx.payment.updateMany({
      where: { razorpayOrderId: orderId, status: { not: 'PAID' } },
      data: { status: 'PAID', razorpayPaymentId: paymentId },
    });
    const payment = await tx.payment.findUnique({ where: { razorpayOrderId: orderId } });
    if (!payment) return null;
    const user = await tx.user.findUniqueOrThrow({ where: { id: payment.userId } });
    if (claimed.count === 0) return { payment, user, granted: false };

    // Step 2: give the user what the plan includes.
    const plan = payment.plan as keyof typeof PLAN_GRANTS;
    const grant = PLAN_GRANTS[plan];
    // Boost packs only add boosts; the plan stays as it is.
    if (grant.bonusBoosts > 0) {
      const updated = await tx.user.update({
        where: { id: user.id },
        data: { bonusBoosts: { increment: grant.bonusBoosts } },
      });
      return { payment, user: updated, granted: true };
    }
    const updated = await tx.user.update({
      where: { id: user.id },
      data:
        plan === 'BOOST'
          ? {
              plan: 'BOOST',
              // A BOOST plan with no end date never ends (demo accounts), so buying again keeps it that way.
              planExpiresAt:
                user.plan === 'BOOST' && user.planExpiresAt === null
                  ? null
                  : nextPlanExpiry(user.plan === 'BOOST' ? user.planExpiresAt : null),
            }
          : {
              bonusSwipes: { increment: grant.bonusSwipes },
              // Keep an active Unlimited plan; otherwise show the Verified badge.
              ...(user.plan === 'BOOST' ? {} : { plan: 'VERIFIED' as const }),
            },
    });
    return { payment, user: updated, granted: true };
  });
}
