// Razorpay helpers: plan prices, test and live modes, the client, signature checks,
// and the one place where a paid order turns into swipes or an Unlimited plan.
//
// Two modes run side by side:
//   test: Razorpay test keys. No real money moves. Used by demo accounts, and by everyone until live keys exist.
//   live: Razorpay live keys. Real money. Used by everyone else once the live keys are set.
// The server picks the mode from the buyer's email and saves it on the order. Every later check uses the
// keys of the order's own mode, so a test payment can never confirm a live order.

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

export type PayMode = 'test' | 'live';

// The demo accounts listed in the README. They always pay with test keys.
export const DEMO_ACCOUNTS = ['aarav', 'rahul', 'kabir', 'vikram', 'priya', 'sneha', 'meera', 'isha'].map(
  (name) => `${name}@flatfit.app`,
);

/** True for the showcase logins above. Their cards are labelled Demo and sorted after real people. */
export const isDemoAccount = (email: string | null | undefined) => !!email && DEMO_ACCOUNTS.includes(email.toLowerCase());

/** True when Razorpay test keys are missing, so test payments run in mock mode. */
export function isMockMode(): boolean {
  return !env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET;
}

/** True when live keys are set, so real payments are switched on. */
export function liveReady(): boolean {
  return !!env.RAZORPAY_LIVE_KEY_ID && !!env.RAZORPAY_LIVE_KEY_SECRET;
}

/** True for accounts that always use test keys: the demo accounts and the TEST_PAYMENT_USERS list. */
export function isTestPayer(email: string | null | undefined): boolean {
  if (!email) return false;
  const extra = env.TEST_PAYMENT_USERS.split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return [...DEMO_ACCOUNTS, ...extra].includes(email.toLowerCase());
}

/**
 * Picks the payment mode for a buyer. Live only when live keys exist and the buyer is not a test account.
 * The choice is made here on the server, so nobody can ask for test mode from the app.
 */
export function payModeFor(email: string | null | undefined): PayMode {
  return liveReady() && !isTestPayer(email) ? 'live' : 'test';
}

/** The key id, secret and webhook secret of one mode. */
export function keysFor(mode: PayMode) {
  return mode === 'live'
    ? {
        keyId: env.RAZORPAY_LIVE_KEY_ID,
        secret: env.RAZORPAY_LIVE_KEY_SECRET,
        webhookSecret: env.RAZORPAY_LIVE_WEBHOOK_SECRET,
      }
    : { keyId: env.RAZORPAY_KEY_ID, secret: env.RAZORPAY_KEY_SECRET, webhookSecret: env.RAZORPAY_WEBHOOK_SECRET };
}

// One Razorpay client per mode, created on first use.
const clients: Partial<Record<PayMode, any>> = {};

/**
 * Returns the Razorpay client for a mode, or null when that mode has no keys.
 * The package is loaded only when needed, so mock mode never touches it.
 */
export async function getRazorpay(mode: PayMode = 'test') {
  const { keyId, secret } = keysFor(mode);
  if (!keyId || !secret) return null;
  if (!clients[mode]) {
    const mod = await import('razorpay');
    const Razorpay = (mod as any).default ?? mod;
    clients[mode] = new Razorpay({ key_id: keyId, key_secret: secret });
  }
  return clients[mode];
}

/** Compares two hex strings in constant time. Different lengths simply mean "no match" (no exception). */
export function safeEqualHex(expected: string, given: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Checks the Razorpay webhook signature (HMAC SHA256 of the raw body) against the test and the live
 * webhook secret. Returns the mode whose secret signed it, or null when neither did.
 */
export function webhookMode(rawBody: Buffer | string, signature: string): PayMode | null {
  for (const mode of ['live', 'test'] as const) {
    const { webhookSecret } = keysFor(mode);
    if (!webhookSecret) continue;
    const expected = crypto
      .createHmac('sha256', webhookSecret)
      .update(rawBody as any)
      .digest('hex');
    if (safeEqualHex(expected, signature)) return mode;
  }
  return null;
}

/**
 * Checks the signature Razorpay gives the browser after checkout (HMAC SHA256 of "orderId|paymentId"),
 * using the secret of the order's own mode. A mode without a secret never passes.
 */
export function verifyCheckoutSignature(
  orderId: string,
  paymentId: string,
  signature: string,
  mode: PayMode = 'test',
): boolean {
  const { secret } = keysFor(mode);
  if (!secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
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
