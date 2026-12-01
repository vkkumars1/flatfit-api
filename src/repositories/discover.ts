// Database queries for the discover deck.
// It finds which users a person can see, after blocks, past swipes, gender and city rules.

import { normalizeCity } from '../lib/cities.js';
import { prisma } from '../lib/prisma.js';
import { normGender, isBinaryGender } from '../lib/gender.js';
import { ensureDemoPool, demoPrefix, demoOn, BOT_PHONE_PREFIX } from '../services/bot.js';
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
export async function loadCandidatePool(
  userId: string,
  cityOverride?: string,
  swipesAvailable: number | null = null,
) {
  // Step 1: load me, my blocks in both directions and my past swipes, all at once.
  const [me, blocks, blockedBy, swipes, likesToMe] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true, lifestyle: true, dealBreakers: true },
    }),
    prisma.block.findMany({ where: { blockerId: userId }, select: { blockedId: true } }),
    prisma.block.findMany({ where: { blockedId: userId }, select: { blockerId: true } }),
    prisma.swipe.findMany({ where: { fromUser: userId }, select: { toUser: true } }),
    // People who liked or boosted me: they go to the top of my deck.
    prisma.swipe.findMany({
      where: { toUser: userId, action: { in: ['LIKE', 'SUPER'] } },
      select: { fromUser: true, action: true },
    }),
  ]);
  if (!me || !me.profile || !me.lifestyle)
    return {
      me: null,
      filters: {} as Filters,
      city: null,
      candidates: [] as any[],
      likedMe: new Map<string, string>(),
    };

  // Step 2: work out the city, the gender rule and the list of ids to leave out.
  const filters = (me.profile.filters ?? {}) as Filters;
  const wanted = cityOverride ?? filters.city ?? me.profile.city ?? undefined;
  const city = wanted === 'ALL' ? null : wanted ? normalizeCity(wanted) : null;
  // City names are compared without caring about upper or lower case ("pune" and "Pune" are one city).
  const inCity = (c: string) => ({ city: { equals: c, mode: 'insensitive' as const } });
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

  // Step 3: make sure there are enough people to swipe. The deck should hold at least as many unswiped people
  // as the swipes this user can still make (bought swipes included), with a few spare. If the city is short,
  // we top it up with more demo flatmates. Unlimited plans count as 40.
  // Real mode accounts never see demo flatmates, so nothing to top up for them.
  const demo = demoOn(me.email);
  const poolCity = city ?? (me.profile.city ? normalizeCity(me.profile.city) : null);
  if (demo && poolCity && isBinaryGender(g)) {
    const gender = g as 'male' | 'female';
    await ensureDemoPool(poolCity, gender);
    const want = Math.min(60, Math.max(20, (swipesAvailable ?? 40) + 5));
    const available = await prisma.user.count({
      where: { id: { notIn: excluded }, profile: inCity(poolCity), ...genderWhere },
    });
    if (available < want) {
      const demoCount = await prisma.user.count({
        where: { phone: { startsWith: demoPrefix(poolCity, gender) } },
      });
      await ensureDemoPool(poolCity, gender, demoCount + (want - available));
    }
  }

  // Step 4: load up to 200 candidates, newest first.
  const candidates = await prisma.user.findMany({
    where: {
      id: { notIn: excluded },
      ...(city ? { profile: inCity(city) } : { profile: { isNot: null } }),
      ...genderWhere,
      ...(demo ? {} : { NOT: { phone: { startsWith: BOT_PHONE_PREFIX } } }),
    },
    orderBy: { createdAt: 'desc' },
    include: { profile: true, lifestyle: true, dealBreakers: true },
    take: 200,
  });

  // Who liked me, and how (LIKE or SUPER), keyed by their id.
  const likedMe = new Map(likesToMe.map((l) => [l.fromUser, l.action as string]));
  return { me, filters, city, candidates, likedMe };
}

// Older rows may still hold "Man" or "Woman", so we match all spellings until scripts/normalize-gender-avatars.ts has run.
function genderAliases(g: string): string[] {
  return g === 'male' ? ['male', 'Male', 'Man', 'man'] : ['female', 'Female', 'Woman', 'woman'];
}
