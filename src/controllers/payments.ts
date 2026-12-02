// Request handlers for paid plans: create an order, confirm a payment (webhook or direct verify), and a mock confirm for demos.

import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { BadRequest, Forbidden, Unauthorized } from '../lib/errors.js';
import {
  PLAN_PRICES,
  isMockMode,
  getRazorpay,
  webhookMode,
  verifyCheckoutSignature,
  grantPurchase,
  payModeFor,
  keysFor,
  type PayMode,
} from '../services/payments.js';
import { swipeQuota, boostQuota, effectivePlan, PLAN_GRANTS } from '../lib/limits.js';
import { randomUUID } from 'node:crypto';

/** The payment mode for the logged-in user: "test" for demo accounts, "live" for everyone else once live keys exist. */
async function modeOf(userId: string): Promise<PayMode> {
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  return payModeFor(me?.email);
}

/** GET /payments/mode: tells the app which mode this user pays in, so it can show or hide the test card hint. */
export async function getPaymentMode(req: Request, res: Response, next: NextFunction) {
  try {
    res.json({ mode: await modeOf((req as any).user.id) });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /payments/order: creates a payment order for a paid plan.
 * The server picks test or live mode from the buyer's account and saves it on the order.
 * In test mode without keys (mock mode) we make a fake order id. Otherwise we create a real Razorpay order.
 */
export async function createOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { plan } = req.body as { plan: keyof typeof PLAN_PRICES };
    const amount = PLAN_PRICES[plan];
    const mode = await modeOf(u.id);
    if (mode === 'test' && isMockMode()) {
      const orderId = `mock_${randomUUID()}`;
      await prisma.payment.create({ data: { userId: u.id, plan, amount, razorpayOrderId: orderId, mode } });
      res.json({ orderId, amount, keyId: 'mock', mock: true, mode });
      return;
    }
    const r = await getRazorpay(mode);
    const order = await r.orders.create({ amount, currency: 'INR', notes: { userId: u.id, plan } });
    await prisma.payment.create({ data: { userId: u.id, plan, amount, razorpayOrderId: order.id, mode } });
    res.json({ orderId: order.id, amount, keyId: keysFor(mode).keyId, mode });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /payments/webhook: called by Razorpay when a payment is captured.
 * This is the backup path (for example if the user closed the tab before the app could confirm).
 * We check the signature on the raw body, then hand the order to grantPurchase, which ignores repeats.
 */
export async function webhook(req: Request, res: Response, next: NextFunction) {
  try {
    const sig = req.headers['x-razorpay-signature'] as string | undefined;
    if (!sig) throw BadRequest('Missing signature');
    const raw: Buffer = (req as any).rawBody ?? Buffer.alloc(0);
    // The signature tells us which mode sent this: the test webhook secret or the live one.
    const mode = webhookMode(raw, sig);
    if (!mode) throw BadRequest('Bad signature');
    const body = JSON.parse(raw.toString('utf8'));
    if (body.event === 'payment.captured') {
      const payment = body.payload.payment.entity;
      // Only confirm an order that was created in the same mode. A test webhook can never pay a live order.
      const row = await prisma.payment.findUnique({ where: { razorpayOrderId: payment.order_id } });
      if (row && row.mode === mode) await grantPurchase(payment.order_id, payment.id);
    }
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /payments/verify: confirms a payment right after checkout, so the app can show the new swipes at once
 * instead of waiting for the webhook. The HMAC check stops forged requests, because only Razorpay and we
 * know RAZORPAY_KEY_SECRET. Returns what the user has now: plan, swipes left and bonus swipes.
 */
export async function verifyPayment(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { orderId, paymentId, signature } = req.body as {
      orderId: string;
      paymentId: string;
      signature: string;
    };
    const row = await prisma.payment.findUnique({ where: { razorpayOrderId: orderId } });
    if (!row || row.userId !== u.id) throw BadRequest('Order not found');
    const mode: PayMode = row.mode === 'live' ? 'live' : 'test';
    if (mode === 'test' && isMockMode()) throw Forbidden('Verify unavailable in mock mode');
    // Check with the secret of the order's own mode.
    if (!verifyCheckoutSignature(orderId, paymentId, signature, mode)) throw Unauthorized('Bad signature');
    await grantPurchase(orderId, paymentId);
    res.json(await purchaseSummary(u.id, row.plan));
  } catch (e) {
    next(e);
  }
}

/** POST /payments/mock-confirm: marks a mock order as paid. Only works in demo mode with mock payments. */
export async function mockConfirm(req: Request, res: Response, next: NextFunction) {
  try {
    if (!env.DEMO_MODE || !isMockMode()) throw Forbidden('Mock confirm disabled');
    const u = (req as any).user;
    const { orderId } = req.body as { orderId: string };
    const row = await prisma.payment.findUnique({ where: { razorpayOrderId: orderId } });
    // Mock confirm is only for test orders. A live order always needs a real Razorpay signature.
    if (!row || row.userId !== u.id || row.mode !== 'test') throw BadRequest('Order not found');
    await grantPurchase(orderId, `mockp_${Date.now()}`);
    res.json(await purchaseSummary(u.id, row.plan));
  } catch (e) {
    next(e);
  }
}

/** What the app needs to show after a purchase: the plan bought, when Unlimited ends, and swipes left now. */
async function purchaseSummary(userId: string, bought: string) {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { plan: true, planExpiresAt: true },
  });
  const [quota, boosts] = await Promise.all([swipeQuota(userId), boostQuota(userId)]);
  const grant = PLAN_GRANTS[bought as keyof typeof PLAN_GRANTS];
  return {
    ok: true,
    bought,
    plan: effectivePlan(user),
    planExpiresAt: user.planExpiresAt,
    swipesLeft: quota.left,
    bonusSwipes: quota.bonusLeft,
    addedSwipes: grant?.bonusSwipes || null,
    boostsLeft: boosts.left,
    addedBoosts: grant?.bonusBoosts || null,
  };
}
