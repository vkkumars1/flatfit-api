import { prisma } from '../lib/prisma.js';
import { normGender, isBinaryGender } from '../lib/gender.js';
import { ensureDemoPool, DEMO_POOL_SIZE } from '../services/bot.js';
import type { Filters } from '../validators/me.js';

/** Turns the saved filter drawer choice into a budget window, or null for "any budget". */
export function budgetWindow(budget: Filters['budget']): [number, number] | null {
  switch (budget) {
    case '10-20': return [10_000, 20_000];
    case '20-35': return [20_000, 35_000];
    case '35+': return [35_000, 1_000_000];
    default: return null;
  }
}

/**
 * Everything the discover deck needs in one place: me, my saved filters, and the candidate users.
 * Rules: never yourself / blocked (either way) / already swiped; same gender for male & female; city from
 * the explicit query, else saved filter ('ALL' = every city), else my own city.
 */
export async function loadCandidatePool(userId: string, cityOverride?: string) {
  const [me, blocks, blockedBy, swipes] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, include: { profile: true, lifestyle: true, dealBreakers: true } }),
    prisma.block.findMany({ where: { blockerId: userId }, select: { blockedId: true } }),
    prisma.block.findMany({ where: { blockedId: userId }, select: { blockerId: true } }),
    prisma.swipe.findMany({ where: { fromUser: userId }, select: { toUser: true } }),
  ]);
  if (!me || !me.profile || !me.lifestyle) return { me: null, filters: {} as Filters, city: null, candidates: [] as any[] };

  const filters = (me.profile.filters ?? {}) as Filters;
  const wanted = cityOverride ?? filters.city ?? me.profile.city ?? undefined;
  const city = wanted === 'ALL' ? null : wanted ?? null;
  const g = normGender(me.gender);
  const genderWhere = isBinaryGender(g) ? { gender: { in: genderAliases(g) } } : {};
  const excluded = Array.from(new Set<string>([userId, ...blocks.map((b) => b.blockedId), ...blockedBy.map((b) => b.blockerId), ...swipes.map((s) => s.toUser)]));

  // why: a thin deck (new city, few signups) gets topped up with demo flatmates so swiping always has cards.
  const poolCity = city ?? me.profile.city;
  if (poolCity && isBinaryGender(g)) {
    const available = await prisma.user.count({ where: { id: { notIn: excluded }, profile: { city: poolCity }, ...genderWhere } });
    if (available < DEMO_POOL_SIZE) await ensureDemoPool(poolCity, g as 'male' | 'female');
  }

  const candidates = await prisma.user.findMany({
    where: {
      id: { notIn: excluded },
      ...(city ? { profile: { city } } : { profile: { isNot: null } }),
      // why: legacy timer bots (pre demo pool) stay out of decks until scripts/cleanup-demo-data.ts removes them.
      phone: { notIn: ['bot:male', 'bot:female'] },
      ...genderWhere,
    },
    orderBy: { createdAt: 'desc' },
    include: { profile: true, lifestyle: true, dealBreakers: true },
    take: 200,
  });

  return { me, filters, city, candidates };
}

// why: older rows may still hold "Man"/"Woman"; match both spellings until scripts/normalize-gender-avatars.ts has run.
function genderAliases(g: string): string[] {
  return g === 'male' ? ['male', 'Male', 'Man', 'man'] : ['female', 'Female', 'Woman', 'woman'];
}
