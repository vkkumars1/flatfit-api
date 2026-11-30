import { prisma } from './prisma.js';

/** Free plan: this many new swipes in any rolling 24 hours. VERIFIED / BOOST are unlimited. */
export const FREE_DAILY_SWIPES = 10;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Remaining free swipes right now, plus when the next one frees up (24h after the oldest swipe in the window).
 * `left` is null for unlimited plans. Plan is read from the DB because the JWT can be stale after an upgrade.
 */
export async function swipeQuota(userId: string, now = new Date()): Promise<{ left: number | null; resetsAt: Date | null }> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { plan: true } });
  if (user?.plan !== 'FREE') return { left: null, resetsAt: null };
  const since = new Date(now.getTime() - WINDOW_MS);
  const recent = await prisma.swipe.findMany({
    where: { fromUser: userId, createdAt: { gte: since } },
    orderBy: { createdAt: 'asc' }, select: { createdAt: true }, take: FREE_DAILY_SWIPES,
  });
  const left = Math.max(0, FREE_DAILY_SWIPES - recent.length);
  const resetsAt = recent.length ? new Date(recent[0]!.createdAt.getTime() + WINDOW_MS) : null;
  return { left, resetsAt };
}

/** Back-compat helper for callers that only need the number. */
export async function swipesLeft(userId: string): Promise<number | null> {
  return (await swipeQuota(userId)).left;
}
