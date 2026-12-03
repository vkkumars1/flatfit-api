// Routes to turn phone notifications on and off. All need a login.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { pushReady, pushTo } from '../services/push.js';

const subSchema = z.object({
  endpoint: z.string().url().max(2048).startsWith('https://'),
  keys: z.object({ p256dh: z.string().min(10).max(512), auth: z.string().min(8).max(256) }),
});

export const pushRouter = Router();
pushRouter.use(requireAuth);
/** The public key the browser needs to subscribe. */
pushRouter.get('/key', (_req, res) => res.json({ key: pushReady() ? env.VAPID_PUBLIC_KEY : null }));
/** Saves this device. A device that was another user's moves to this user. Sends a welcome notification. */
pushRouter.post('/subscribe', validate(subSchema), async (req, res, next) => {
  try {
    const userId = (req as any).user.id as string;
    const { endpoint, keys } = req.body as z.infer<typeof subSchema>;
    const existing = await prisma.pushSub.findUnique({ where: { endpoint } });
    const row = await prisma.pushSub.upsert({
      where: { endpoint },
      create: { userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, nudgedAt: new Date() },
      update: { userId, p256dh: keys.p256dh, auth: keys.auth },
    });
    if (!existing) void pushTo(userId, { title: 'Notifications are on 🔔', body: "We'll ping you when someone likes you or messages you.", url: '/discover', tag: 'welcome' }, [row]);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});
/** Removes this device (used on logout). */
pushRouter.post('/unsubscribe', validate(subSchema.pick({ endpoint: true })), async (req, res, next) => {
  try {
    await prisma.pushSub.deleteMany({ where: { endpoint: (req.body as { endpoint: string }).endpoint, userId: (req as any).user.id } });
    res.status(204).send();
  } catch (e) {
    next(e);
  }
});
