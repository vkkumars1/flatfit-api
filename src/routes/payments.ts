// Payment routes: create an order, verify a payment, the Razorpay webhook and a mock confirm for demos.
// The raw body the webhook needs is saved by the JSON parser in app.ts.

import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import { paymentOrderSchema, paymentVerifySchema } from '../validators/payments.js';
import { createOrder, webhook, verifyPayment, mockConfirm } from '../controllers/payments.js';

/** Route list. The webhook is called by Razorpay, so it has no user login. The others need a logged-in user. */
export const paymentsRouter = Router();
paymentsRouter.post('/order', requireAuth, validate(paymentOrderSchema), createOrder);
paymentsRouter.post('/verify', requireAuth, validate(paymentVerifySchema), verifyPayment);
paymentsRouter.post('/webhook', webhook);
paymentsRouter.post('/mock-confirm', requireAuth, mockConfirm);
