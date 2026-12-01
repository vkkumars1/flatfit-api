// Swipe limits and paid plans.
// Free: 10 new swipes in any rolling 24 hours.
// Swipe Pack (VERIFIED): adds 40 bonus swipes that never expire. They are used after the free ones run out.
// Unlimited (BOOST): no limit for 30 days. Paying again adds another 30 days.
// Boosts (super likes): 2 free in any rolling 24 hours, then boosts bought in packs of 2, 4 or 8.
// A boost does not use up a normal swipe.

import { prisma } from './prisma.js';

/** Free plan: this many new swipes in any rolling 24 hours. */
export const FREE_DAILY_SWIPES = 10;
// Length of the rolling window, in milliseconds.
const WINDOW_MS = 24 * 60 * 60 * 1000;
/** How long one Unlimited purchase lasts. */
export const PLAN_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

/** What each paid plan gives. The app shows these same numbers on the plan cards. */
export const PLAN_GRANTS = {
  VERIFIED: { bonusSwipes: 40, unlimitedDays: 0, bonusBoosts: 0 },
  BOOST: { bonusSwipes: 0, unlimitedDays: 30, bonusBoosts: 0 },
  BOOSTS_2: { bonusSwipes: 0, unlimitedDays: 0, bonusBoosts: 2 },
  BOOSTS_4: { bonusSwipes: 0, unlimitedDays: 0, bonusBoosts: 4 },
  BOOSTS_8: { bonusSwipes: 0, unlimitedDays: 0, bonusBoosts: 8 },
} as const;

/** Free boosts in any rolling 24 hours. */
export const FREE_DAILY_BOOSTS = 2;

type PlanUser = { plan: string; planExpiresAt: Date | null };

/**
 * True when the user has unlimited swipes right now.
 * That is an Unlimited (BOOST) plan that has not ended. A BOOST plan with no end date never ends
 * (we use that for the demo accounts).
 */
export function hasUnlimited(user: PlanUser, now = new Date()): boolean {
  return user.plan === 'BOOST' && (!user.planExpiresAt || user.planExpiresAt > now);
}

/** The plan to show the user right now. An Unlimited plan that has ended shows as the Swipe Pack badge. */
export function effectivePlan(user: PlanUser, now = new Date()): string {
  if (user.plan === 'BOOST' && !hasUnlimited(user, now)) return 'VERIFIED';
  return user.plan;
}

/** New end date for Unlimited: add 30 days to the current end if it is still running, otherwise to now. */
export function nextPlanExpiry(current: Date | null, now = new Date()): Date {
  const start = current && current > now ? current : now;
  return new Date(start.getTime() + PLAN_PERIOD_MS);
}

/**
 * The pure math behind the quota, kept separate so it is easy to test.
 * `recentCount` is how many swipes were made in the last 24 hours.
 */
export function quotaFrom(input: { unlimited: boolean; recentCount: number; bonusSwipes: number }) {
  if (input.unlimited) return { freeLeft: null, bonusLeft: input.bonusSwipes, left: null };
  const freeLeft = Math.max(0, FREE_DAILY_SWIPES - input.recentCount);
  return { freeLeft, bonusLeft: input.bonusSwipes, left: freeLeft + input.bonusSwipes };
}

/**
 * Swipes left right now for one user.
 * `left` is null when swipes are unlimited. `resetsAt` is when the next free swipe frees up
 * (24 hours after the oldest swipe in the window). The plan is read from the database, not the token,
 * because the token can be out of date right after a purchase.
 */
export async function swipeQuota(userId: string, now = new Date()) {
  // Step 1: load the plan and the swipes made in the last 24 hours (oldest first) at the same time.
  const since = new Date(now.getTime() - WINDOW_MS);
  const [user, recentSwipes] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { plan: true, planExpiresAt: true, bonusSwipes: true },
    }),
    prisma.swipe.findMany({
      // Boosts (SUPER) have their own allowance, so they do not use up normal swipes.
      where: { fromUser: userId, createdAt: { gte: since }, action: { not: 'SUPER' } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
      take: FREE_DAILY_SWIPES,
    }),
  ]);
  const unlimited = user ? hasUnlimited(user, now) : false;
  const recent = unlimited ? [] : recentSwipes;
  // Step 2: combine free and bonus swipes.
  const q = quotaFrom({ unlimited, recentCount: recent.length, bonusSwipes: user?.bonusSwipes ?? 0 });
  const resetsAt = recent.length ? new Date(recent[0]!.createdAt.getTime() + WINDOW_MS) : null;
  return { ...q, resetsAt };
}

/** Older helper kept for callers that only need the number of swipes left. */
export async function swipesLeft(userId: string): Promise<number | null> {
  return (await swipeQuota(userId)).left;
}

/** The pure math for boosts, kept separate so it is easy to test. */
export function boostQuotaFrom(input: { recentBoosts: number; bonusBoosts: number }) {
  const freeLeft = Math.max(0, FREE_DAILY_BOOSTS - input.recentBoosts);
  return { freeLeft, bonusLeft: input.bonusBoosts, left: freeLeft + input.bonusBoosts };
}

/** Boosts left right now: free ones (2 per rolling 24 hours) plus bought ones, and when the next free one frees up. */
export async function boostQuota(userId: string, now = new Date()) {
  const since = new Date(now.getTime() - WINDOW_MS);
  const [user, recent] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { bonusBoosts: true } }),
    prisma.swipe.findMany({
      where: { fromUser: userId, action: 'SUPER', createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
      take: FREE_DAILY_BOOSTS,
    }),
  ]);
  const q = boostQuotaFrom({ recentBoosts: recent.length, bonusBoosts: user?.bonusBoosts ?? 0 });
  const resetsAt = recent.length ? new Date(recent[0]!.createdAt.getTime() + WINDOW_MS) : null;
  return { ...q, resetsAt };
}
