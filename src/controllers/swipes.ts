import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { invalidateDiscover } from '../lib/cache.js';
import { maybeAutoLikeBack, sendOpener } from '../services/bot.js';
import { swipesLeft, FREE_DAILY_SWIPES, startOfDayIST } from '../lib/limits.js';
import { AppError } from '../lib/errors.js';
import { computeScore } from '../services/matching.js';
import { emitMatchEvent } from '../sockets/index.js';

export async function postSwipe(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { toUserId, action } = req.body as { toUserId: string; action: 'LIKE'|'PASS'|'SUPER' };

    // why: free plan = 10 new swipes a day. Re-swiping someone you already swiped doesn't cost a swipe.
    const left = await swipesLeft(u.id);
    const repeat = await prisma.swipe.findUnique({ where: { fromUser_toUser: { fromUser: u.id, toUser: toUserId } }, select: { id: true } });
    if (left !== null && left <= 0 && !repeat) {
      const resetsAt = new Date(startOfDayIST().getTime() + 86_400_000);
      throw new AppError('SWIPE_LIMIT', `You've used your ${FREE_DAILY_SWIPES} free swipes for today`, 402, { limit: FREE_DAILY_SWIPES, resetsAt });
    }

    // why: demo flow, after a minute of swiping the next right swipe on a demo flatmate is a match.
    const autoMatched = action !== 'PASS' && await maybeAutoLikeBack(u.id, toUserId);

    // why: wrap swipe + match creation in a tx so we never produce a half match.
    const result = await prisma.$transaction(async (tx) => {
      await tx.swipe.upsert({
        where: { fromUser_toUser: { fromUser: u.id, toUser: toUserId } },
        update: { action },
        create: { fromUser: u.id, toUser: toUserId, action },
      });
      let matched = false, matchId: string | null = null;
      if (action !== 'PASS') {
        const other = await tx.swipe.findUnique({ where: { fromUser_toUser: { fromUser: toUserId, toUser: u.id } } });
        if (other && other.action !== 'PASS') {
          const [userA, userB] = u.id < toUserId ? [u.id, toUserId] : [toUserId, u.id];
          const me = await tx.user.findUnique({ where: { id: u.id }, include: { profile: true, lifestyle: true } });
          const them = await tx.user.findUnique({ where: { id: toUserId }, include: { profile: true, lifestyle: true } });
          let score = 70;
          if (me?.profile && me.lifestyle && them?.profile && them.lifestyle) {
            score = computeScore(
              { ...me.lifestyle, city: me.profile.city, budgetMin: me.profile.budgetMin, budgetMax: me.profile.budgetMax } as any,
              { ...them.lifestyle, city: them.profile.city, budgetMin: them.profile.budgetMin, budgetMax: them.profile.budgetMax } as any,
            ).score;
          }
          const match = await tx.match.upsert({
            where: { userA_userB: { userA, userB } },
            update: {},
            create: { userA, userB, score },
          });
          matched = true; matchId = match.id;
        }
      }
      return { matched, matchId };
    });

    invalidateDiscover(u.id);

    if (result.matched && result.matchId) {
      emitMatchEvent(u.id, toUserId, result.matchId);
      if (autoMatched) sendOpener(result.matchId, toUserId, u.id);
    }
    res.json({ ...result, swipesLeft: left === null ? null : Math.max(0, left - (repeat ? 0 : 1)) });
  } catch (e) { next(e); }
}
