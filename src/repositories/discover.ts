// Database queries for the discover deck.
// It finds which users a person can see, after blocks, past swipes, gender and city rules.

import { prisma } from '../lib/prisma.js';
import { normGender, isBinaryGender } from '../lib/gender.js';
import { ensureDemoPool } from '../services/bot.js';
import type { Filters } from '../validators/me.js';

/** Turns the saved filter drawer choice into a budget window, or null for "any budget". */
export function budgetWindow(budget: Filters['budget']): [number, number] | null {
  switch (budget) {
    case '10-20':
      return [10_000, 20_000];
    case '20-35':
      return [20_000, 35_000];
    case '35+':
      return [35_000, 1_000_000];
    default:
      return null;
  }
}

/**
 * Loads everything the discover deck needs in one place: me, my saved filters and the candidate users.
 * Rules: never show yourself, anyone blocked (in either direction) or anyone already swiped.
 * Male and female users only see the same gender.
 * The city comes from the query first, then the saved filter ('ALL' means every city), then my own city.
 */
export async function loadCandidatePool(userId: string, cityOverride?: string) {
  // Step 1: load me, my blocks in both directions and my past swipes, all at once.
  const [me, blocks, blockedBy, swipes] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true, lifestyle: true, dealBreakers: true },
    }),
    prisma.block.findMany({ where: { blockerId: userId }, select: { blockedId: true } }),
    prisma.block.findMany({ where: { blockedId: userId }, select: { blockerId: true } }),
    prisma.swipe.findMany({ where: { fromUser: userId }, select: { toUser: true } }),
  ]);
  if (!me || !me.profile || !me.lifestyle)
    return { me: null, filters: {} as Filters, city: null, candidates: [] as any[] };

  // Step 2: work out the city, the gender rule and the list of ids to leave out.
  const filters = (me.profile.filters ?? {}) as Filters;
  const wanted = cityOverride ?? filters.city ?? me.profile.city ?? undefined;
  const city = wanted === 'ALL' ? null : (wanted ?? null);
  const g = normGender(me.gender);
  const genderWhere = isBinaryGender(g) ? { gender: { in: genderAliases(g) } } : {};
  const excluded = Array.from(
    new Set<string>([
      userId,
      ...blocks.map((b) => b.blockedId),
      ...blockedBy.map((b) => b.blockerId),
      ...swipes.map((s) => s.toUser),
    ]),
  );

  // Step 3: make sure the demo flatmates exist for this city and gender.
  // Every deck includes them (the check is cheap and safe to repeat), so the 1-minute demo match always has someone to land on.
  const poolCity = city ?? me.profile.city;
  if (poolCity && isBinaryGender(g)) await ensureDemoPool(poolCity, g as 'male' | 'female');

  // Step 4: load up to 200 candidates, newest first.
  const candidates = await prisma.user.findMany({
    where: {
      id: { notIn: excluded },
      ...(city ? { profile: { city } } : { profile: { isNot: null } }),
      ...genderWhere,
    },
    orderBy: { createdAt: 'desc' },
    include: { profile: true, lifestyle: true, dealBreakers: true },
    take: 200,
  });

  return { me, filters, city, candidates };
}

// Older rows may still hold "Man" or "Woman", so we match all spellings until scripts/normalize-gender-avatars.ts has run.
function genderAliases(g: string): string[] {
  return g === 'male' ? ['male', 'Male', 'Man', 'man'] : ['female', 'Female', 'Woman', 'woman'];
}
