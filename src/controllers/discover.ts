// Request handler for the discover deck.
// It filters candidates, scores them for fit, mixes in demo flatmates, and pages the result.

import type { Request, Response, NextFunction } from 'express';
import { loadCandidatePool, budgetWindow } from '../repositories/discover.js';
import { computeScore, reasons } from '../services/matching.js';
import { cache, cacheKey } from '../lib/cache.js';
import { swipeQuota, boostQuota, FREE_DAILY_SWIPES, FREE_DAILY_BOOSTS } from '../lib/limits.js';
import { isBotPhone } from '../services/bot.js';
import { isDemoAccount } from '../services/payments.js';
import { normGender } from '../lib/gender.js';
import type { Filters } from '../validators/me.js';

// One card in the discover deck. "real" and "joined" are only used for sorting; the sent card says demo: true for demo flatmates.
type Card = Record<string, unknown> & {
  userId: string;
  score: number;
  real: boolean;
  joined: number;
  likedYou: boolean;
  boostedYou: boolean;
};

/** Applies the deal-breaker chosen in the filter drawer to a candidate's lifestyle. "No parties" means a guests level of 3 or less. */
function passesDealBreaker(
  dealBreaker: Filters['dealBreaker'],
  l: { smoking: boolean; pets: boolean; guestsLevel: number },
): boolean {
  if (dealBreaker === 'NO_SMOKING') return !l.smoking;
  if (dealBreaker === 'NO_PETS') return !l.pets;
  if (dealBreaker === 'NO_PARTIES') return l.guestsLevel <= 3;
  return true;
}

/**
 * GET /discover: returns the next page of people to swipe on, best fit first.
 * The full deck is built once and cached for a minute, then paged with a cursor.
 */
export async function getDiscover(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const city = (req.query.city as string | undefined) ?? undefined;
    const cursor = req.query.cursor as string | undefined;
    const key = cacheKey('discover', u.id, city ?? '', cursor ?? '');

    // Step 1: use the cached deck if we have one.
    let cached = cache.get<{ items: Card[]; filters: Filters; myCity: string | null; myGender: string }>(key);
    if (!cached) {
      // Step 2: load candidates. A user without a finished profile gets an empty deck.
      // The deck should hold enough people for every swipe this user can still make.
      const quotaNow = await swipeQuota(u.id);
      const { me, filters, candidates, likedMe } = await loadCandidatePool(u.id, city, quotaNow.left);
      if (!me) {
        const q = await swipeQuota(u.id);
        res.json({
          items: [],
          nextCursor: null,
          filters: {},
          swipesLeft: q.left,
          bonusSwipes: q.bonusLeft,
          resetsAt: q.resetsAt,
          dailyLimit: FREE_DAILY_SWIPES,
        });
        return;
      }
      // Step 3: filter and score every candidate.
      // The budget check uses the filter window when one is chosen, or else my own budget from onboarding.
      const [minB, maxB] = budgetWindow(filters.budget) ?? [
        me.profile!.budgetMin ?? 0,
        me.profile!.budgetMax ?? 1_000_000,
      ];
      const a = {
        ...me.lifestyle!,
        city: me.profile!.city,
        budgetMin: me.profile!.budgetMin,
        budgetMax: me.profile!.budgetMax,
      };
      const items: Card[] = [];
      for (const c of candidates) {
        if (!c.profile || !c.lifestyle) continue;
        const cMin = c.profile.budgetMin ?? 0,
          cMax = c.profile.budgetMax ?? 1_000_000;
        if (cMax < minB || cMin > maxB) continue;
        if (!passesDealBreaker(filters.dealBreaker, c.lifestyle)) continue;
        // We score as if they were in my city, so a cross-city filter still ranks by lifestyle fit, not by place.
        const b = {
          ...c.lifestyle,
          city: me.profile!.city,
          budgetMin: c.profile.budgetMin,
          budgetMax: c.profile.budgetMax,
        };
        const { score, breakdown } = computeScore(a as any, b as any);
        const age = c.dob ? Math.floor((Date.now() - new Date(c.dob).getTime()) / (365.25 * 86400000)) : null;
        items.push({
          userId: c.id,
          name: c.name,
          gender: c.gender,
          age,
          city: c.profile.city,
          occupation: c.profile.occupation,
          bio: c.profile.bio,
          photos: c.profile.photos,
          score,
          topReasons: reasons(breakdown).top,
          lifestyleChips: [
            { label: 'Cleanliness', same: a.cleanliness === b.cleanliness },
            { label: 'Smoking', same: a.smoking === b.smoking },
            { label: 'Diet', same: a.diet === b.diet },
          ],
          budgetMin: c.profile.budgetMin,
          budgetMax: c.profile.budgetMax,
          // Shown as a badge on the card, so you know this person already wants to match.
          likedYou: likedMe.has(c.id),
          boostedYou: likedMe.get(c.id) === 'SUPER',
          // Real = someone who signed up. Bots, seeded sample profiles (no email) and the showcase logins are demo.
          real: !!c.email && !isBotPhone(c.phone) && !isDemoAccount(c.email),
          joined: c.createdAt.getTime(),
        });
      }
      // Step 4: real people always come before demo flatmates. Among real people, someone who boosted or
      // liked me is first, then the newest sign-up, so a friend who just joined is on top.
      // Demo flatmates fill the rest of the deck: the ones who boosted or liked me first, then best fit.
      const byFit = (x: Card, y: Card) => y.score - x.score || x.userId.localeCompare(y.userId);
      const rank = (c: Card) => (c.boostedYou ? 0 : c.likedYou ? 1 : 2);
      const real = items.filter((c) => c.real).sort((x, y) => rank(x) - rank(y) || y.joined - x.joined),
        demo = items.filter((c) => !c.real).sort((x, y) => rank(x) - rank(y) || byFit(x, y));
      items.length = 0;
      items.push(...real, ...demo);
      cached = { items, filters, myCity: me.profile!.city ?? null, myGender: normGender(me.gender) };
      cache.set(key, cached);
    }

    // Step 5: cut out the page after the cursor and add the swipe quota.
    const pageSize = 20;
    const all = cached.items;
    const startIdx = cursor ? all.findIndex((x) => x.userId === cursor) + 1 : 0;
    const page = all.slice(startIdx, startIdx + pageSize).map(({ real, joined: _joined, ...card }) => ({ ...card, demo: !real }));
    const nextCursor = startIdx + pageSize < all.length ? (page[page.length - 1]?.userId as string) : null;
    const [quota, boosts] = await Promise.all([swipeQuota(u.id), boostQuota(u.id)]);
    res.json({
      items: page,
      nextCursor,
      filters: cached.filters,
      myCity: cached.myCity,
      myGender: cached.myGender,
      swipesLeft: quota.left,
      bonusSwipes: quota.bonusLeft,
      resetsAt: quota.resetsAt,
      dailyLimit: FREE_DAILY_SWIPES,
      boostsLeft: boosts.left,
      boostResetsAt: boosts.resetsAt,
      boostDailyLimit: FREE_DAILY_BOOSTS,
    });
  } catch (e) {
    next(e);
  }
}
