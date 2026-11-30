import { prisma } from './prisma.js';

/** Free plan gets this many swipes per day (IST); VERIFIED / BOOST are unlimited. */
export const FREE_DAILY_SWIPES = 10;

/** Midnight in India (UTC+5:30), since every user is in an Indian city. */
export function startOfDayIST(now = new Date()): Date {
  const IST_MS = 330 * 60_000;
  const ist = new Date(now.getTime() + IST_MS);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - IST_MS);
}

/** Remaining swipes today, or null when the plan is unlimited. Plan is read from the DB (JWT can be stale after an upgrade). */
export async function swipesLeft(userId: string): Promise<number | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { plan: true } });
  if (user?.plan !== 'FREE') return null;
  const used = await prisma.swipe.count({ where: { fromUser: userId, createdAt: { gte: startOfDayIST() } } });
  return Math.max(0, FREE_DAILY_SWIPES - used);
}
