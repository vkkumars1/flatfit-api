import type { Request, Response, NextFunction } from 'express';
import { loadCandidatePool, budgetWindow } from '../repositories/discover.js';
import { computeScore, reasons } from '../services/matching.js';
import { cache, cacheKey } from '../lib/cache.js';
import { swipeQuota, FREE_DAILY_SWIPES } from '../lib/limits.js';
import { isBotPhone } from '../services/bot.js';
import type { Filters } from '../validators/me.js';

type Card = Record<string, unknown> & { userId: string; score: number; real: boolean };

/** Deal-breaker filter from the drawer, applied on the candidate's lifestyle. */
function passesDealBreaker(dealBreaker: Filters['dealBreaker'], l: { smoking: boolean; pets: boolean; guestsLevel: number }): boolean {
  if (dealBreaker === 'NO_SMOKING') return !l.smoking;
  if (dealBreaker === 'NO_PETS') return !l.pets;
  if (dealBreaker === 'NO_PARTIES') return l.guestsLevel <= 3;
  return true;
}

export async function getDiscover(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const city = (req.query.city as string | undefined) ?? undefined;
    const cursor = req.query.cursor as string | undefined;
    const key = cacheKey('discover', u.id, city ?? '', cursor ?? '');

    let cached = cache.get<{ items: Card[]; filters: Filters; myCity: string | null }>(key);
    if (!cached) {
      const { me, filters, candidates } = await loadCandidatePool(u.id, city);
      if (!me) { const q = await swipeQuota(u.id); res.json({ items: [], nextCursor: null, filters: {}, swipesLeft: q.left, resetsAt: q.resetsAt, dailyLimit: FREE_DAILY_SWIPES }); return; }
      // why: budget overlap uses the filter window when one is chosen, else my own budget from onboarding.
      const [minB, maxB] = budgetWindow(filters.budget) ?? [me.profile!.budgetMin ?? 0, me.profile!.budgetMax ?? 1_000_000];
      const a = { ...me.lifestyle!, city: me.profile!.city, budgetMin: me.profile!.budgetMin, budgetMax: me.profile!.budgetMax };
      const items: Card[] = [];
      for (const c of candidates) {
        if (!c.profile || !c.lifestyle) continue;
        const cMin = c.profile.budgetMin ?? 0, cMax = c.profile.budgetMax ?? 1_000_000;
        if (cMax < minB || cMin > maxB) continue;
        if (!passesDealBreaker(filters.dealBreaker, c.lifestyle)) continue;
        // why: score against my own city so a cross-city filter still ranks lifestyle fit, not geography.
        const b = { ...c.lifestyle, city: me.profile!.city, budgetMin: c.profile.budgetMin, budgetMax: c.profile.budgetMax };
        const { score, breakdown } = computeScore(a as any, b as any);
        const age = c.dob ? Math.floor((Date.now() - new Date(c.dob).getTime()) / (365.25 * 86400000)) : null;
        items.push({
          userId: c.id, name: c.name, gender: c.gender, age, city: c.profile.city,
          occupation: c.profile.occupation, bio: c.profile.bio,
          photos: c.profile.photos, score, topReasons: reasons(breakdown).top,
          lifestyleChips: [
            { label: 'Cleanliness', same: a.cleanliness === b.cleanliness },
            { label: 'Smoking', same: a.smoking === b.smoking },
            { label: 'Diet', same: a.diet === b.diet },
          ],
          budgetMin: c.profile.budgetMin, budgetMax: c.profile.budgetMax,
          real: !isBotPhone(c.phone),
        });
      }
      // why: interleave real people and demo flatmates (real first), best fit first within each group, so a friend
      // who just signed up is on top and a demo flatmate is never more than a swipe away within the 10 free swipes.
      const byFit = (x: Card, y: Card) => (y.score - x.score) || x.userId.localeCompare(y.userId);
      const real = items.filter((c) => c.real).sort(byFit), demo = items.filter((c) => !c.real).sort(byFit);
      items.length = 0;
      for (let i = 0; i < Math.max(real.length, demo.length); i++) { if (real[i]) items.push(real[i]); if (demo[i]) items.push(demo[i]); }
      cached = { items, filters, myCity: me.profile!.city ?? null };
      cache.set(key, cached);
    }

    const pageSize = 20;
    const all = cached.items;
    const startIdx = cursor ? all.findIndex((x) => x.userId === cursor) + 1 : 0;
    const page = all.slice(startIdx, startIdx + pageSize).map(({ real: _real, ...card }) => card);
    const nextCursor = startIdx + pageSize < all.length ? (page[page.length - 1]?.userId as string) : null;
    const quota = await swipeQuota(u.id);
    res.json({ items: page, nextCursor, filters: cached.filters, myCity: cached.myCity, swipesLeft: quota.left, resetsAt: quota.resetsAt, dailyLimit: FREE_DAILY_SWIPES });
  } catch (e) { next(e); }
}
