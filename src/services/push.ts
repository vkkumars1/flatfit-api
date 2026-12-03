// Phone and browser notifications (Web Push), like the ones food apps send.
// Sent for a new like, a match, a chat message while the app is closed, and a friendly daily nudge.
// With no VAPID keys set, nothing is sent and the app works as before.

import webpush from 'web-push';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { isBotPhone } from './bot.js';
import { isOnline } from '../sockets/index.js';

export const pushReady = () => !!env.VAPID_PUBLIC_KEY && !!env.VAPID_PRIVATE_KEY;
if (pushReady()) webpush.setVapidDetails('mailto:codewithvarun123@gmail.com', env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);

export type PushMessage = { title: string; body: string; url: string; tag?: string };

/** Sends to every device of a user. Dead subscriptions (the browser unsubscribed, or logged out) are removed. Never throws. */
export async function pushTo(userId: string, msg: PushMessage, only?: { id: string }[]): Promise<number> {
  if (!pushReady()) return 0;
  let sent = 0;
  try {
    const subs = only ?? (await prisma.pushSub.findMany({ where: { userId } }));
    for (const s of subs as { id: string; endpoint: string; p256dh: string; auth: string }[]) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 3600 });
        sent++;
      } catch (err: any) {
        if (err?.statusCode === 404 || err?.statusCode === 410) await prisma.pushSub.delete({ where: { id: s.id } }).catch(() => undefined);
        else logger.warn({ status: err?.statusCode }, 'push not accepted');
      }
    }
  } catch (err) {
    logger.warn({ err }, 'push failed');
  }
  return sent;
}

const first = (name: string) => name.split(' ')[0] || name;

/** The notification for a like or a match. */
export function pushFor(kind: 'like' | 'match' | 'message', fromName: string, extra = ''): PushMessage {
  const n = first(fromName);
  if (kind === 'like') return { title: `${n} wants to be your flatmate 👀`, body: 'Open FlatFit to say yes or pass.', url: '/discover', tag: 'like' };
  if (kind === 'match') return { title: `It's a match with ${n}! 🎉`, body: 'Say hi before someone else does 😉', url: '/matches', tag: 'match' };
  return { title: `${n} sent you a message 💬`, body: extra.slice(0, 120), url: extra ? '/matches' : '/matches', tag: 'msg' };
}

// Friendly nudges, in the playful style of food delivery apps. Kept honest: no fake people or fake numbers.
export const NUDGES: Omit<PushMessage, 'url'>[] = [
  { title: 'Your future flatmate is out there 🏠', body: 'A few swipes today could find them. Your free swipes are waiting.' },
  { title: 'Swipes refilled ✨', body: 'Your 10 free swipes are back. Go find your kind of flatmate.' },
  { title: 'Flat hunting? We got you 🔑', body: 'New profiles keep joining. Take a quick look.' },
  { title: 'Chai + swipes = perfect break ☕', body: 'Two minutes on FlatFit, maybe one great flatmate.' },
  { title: 'Room for one more? 🛋️', body: 'Check who matches your budget and habits today.' },
  { title: 'Late night owl or early bird? 🦉', body: 'Find a flatmate whose clock matches yours.' },
];

/**
 * Once an hour: each device that has not had a nudge in the last 24 hours gets one, but only between
 * 10 am and 9 pm India time, so nobody is woken up.
 * ponytail: a timer in this one server; move to a real scheduler if the API ever runs on several servers.
 */
export async function sendDailyNudges(now = new Date()): Promise<number> {
  if (!pushReady()) return 0;
  const istHour = (now.getUTCHours() + 5 + (now.getUTCMinutes() + 30 >= 60 ? 1 : 0)) % 24;
  if (istHour < 10 || istHour >= 21) return 0;
  const due = await prisma.pushSub.findMany({
    where: { OR: [{ nudgedAt: null }, { nudgedAt: { lt: new Date(now.getTime() - 24 * 3600_000) } }] },
    take: 200,
  });
  let sent = 0;
  for (const s of due) {
    const pick = NUDGES[(now.getUTCDate() + s.id.charCodeAt(s.id.length - 1)) % NUDGES.length]!;
    await prisma.pushSub.update({ where: { id: s.id }, data: { nudgedAt: now } });
    sent += await pushTo(s.userId, { ...pick, url: '/discover', tag: 'nudge' }, [s]);
  }
  return sent;
}

/** Starts the hourly nudge timer. */
export function startNudges(): void {
  if (!pushReady()) return;
  setInterval(() => void sendDailyNudges().catch(() => undefined), 3600_000).unref();
}

/** Real person check, so demo flatmates never get pushes. */
export const pushable = (phone: string | null | undefined) => !isBotPhone(phone);

/** A chat message: pushed only when the person does not have FlatFit open. */
export async function pushMessage(toUserId: string, fromUserId: string, text: string): Promise<void> {
  try {
    if (!pushReady() || (await isOnline(toUserId))) return;
    const from = await prisma.user.findUnique({ where: { id: fromUserId }, select: { name: true } });
    await pushTo(toUserId, pushFor('message', from?.name ?? 'Your match', text));
  } catch (err) {
    logger.warn({ err }, 'message push failed');
  }
}
