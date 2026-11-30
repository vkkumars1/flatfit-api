// Request handler for swipes. This is where likes turn into matches.

import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { invalidateDiscover } from '../lib/cache.js';
import { isMilestoneSwipe, milestoneLikeBack, createMilestoneMatch, sendOpener } from '../services/bot.js';
import { swipeQuota, FREE_DAILY_SWIPES } from '../lib/limits.js';
import { AppError } from '../lib/errors.js';
import { computeScore } from '../services/matching.js';
import { emitMatchEvent } from '../sockets/index.js';

/**
 * POST /swipes: records a like, pass or super like.
 * If the other user already liked back, it creates a match and tells both users live.
 * Every 10th swipe also gives a demo match. Returns { matched, matchId, bonusMatch, swipesLeft, bonusSwipes }.
 */
export async function postSwipe(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { toUserId, action } = req.body as { toUserId: string; action: 'LIKE' | 'PASS' | 'SUPER' };

    // Step 1: check the swipe limit. Swiping again on someone you already swiped is always free.
    // Free swipes are used first (10 per rolling 24 hours), then bonus swipes from a Swipe Pack.
    // These three reads do not depend on each other, so they run at the same time (one round trip, not three).
    const [quota, repeat, swipesSoFar] = await Promise.all([
      swipeQuota(u.id),
      prisma.swipe.findUnique({
        where: { fromUser_toUser: { fromUser: u.id, toUser: toUserId } },
        select: { id: true },
      }),
      prisma.swipe.count({ where: { fromUser: u.id } }),
    ]);
    const outOfSwipes = () =>
      new AppError('SWIPE_LIMIT', `You've used your ${FREE_DAILY_SWIPES} free swipes for today`, 402, {
        limit: FREE_DAILY_SWIPES,
        resetsAt: quota.resetsAt,
      });
    if (quota.left !== null && quota.left <= 0 && !repeat) throw outOfSwipes();
    const spendsBonus = quota.left !== null && quota.freeLeft === 0 && !repeat;
    if (spendsBonus) {
      // Spend one bonus swipe. The "bonusSwipes > 0" condition makes this safe if two swipes arrive together.
      const spent = await prisma.user.updateMany({
        where: { id: u.id, bonusSwipes: { gt: 0 } },
        data: { bonusSwipes: { decrement: 1 } },
      });
      if (spent.count === 0) throw outOfSwipes();
    }

    // Step 2: every 10th swipe is a demo match. If this is a like on a demo flatmate, they like back.
    const totalSwipes = swipesSoFar + (repeat ? 0 : 1);
    const milestone = !repeat && isMilestoneSwipe(totalSwipes);
    const demoLikedBack = milestone && action !== 'PASS' && (await milestoneLikeBack(u.id, toUserId));

    // Step 3: save the swipe, and create the match if they already liked me back.
    // No transaction is needed: both writes are "insert or keep" on unique keys, so even if two people
    // like each other at the same moment there is exactly one match. (A transaction here had to wait for
    // the app's single database connection and made swipes slow when other requests were busy.)
    const result = await (async () => {
      await prisma.swipe.upsert({
        where: { fromUser_toUser: { fromUser: u.id, toUser: toUserId } },
        update: { action },
        create: { fromUser: u.id, toUser: toUserId, action },
      });
      if (action === 'PASS') return { matched: false, matchId: null as string | null };
      const other = await prisma.swipe.findUnique({
        where: { fromUser_toUser: { fromUser: toUserId, toUser: u.id } },
      });
      if (!other || other.action === 'PASS') return { matched: false, matchId: null as string | null };
      const [userA, userB] = u.id < toUserId ? [u.id, toUserId] : [toUserId, u.id];
      const [me, them] = await Promise.all([
        prisma.user.findUnique({ where: { id: u.id }, include: { profile: true, lifestyle: true } }),
        prisma.user.findUnique({ where: { id: toUserId }, include: { profile: true, lifestyle: true } }),
      ]);
      // Score the match. If either side has no profile or lifestyle yet, use a neutral 70.
      let score = 70;
      if (me?.profile && me.lifestyle && them?.profile && them.lifestyle) {
        score = computeScore(
          {
            ...me.lifestyle,
            city: me.profile.city,
            budgetMin: me.profile.budgetMin,
            budgetMax: me.profile.budgetMax,
          } as any,
          {
            ...them.lifestyle,
            city: them.profile.city,
            budgetMin: them.profile.budgetMin,
            budgetMax: them.profile.budgetMax,
          } as any,
        ).score;
      }
      const match = await prisma.match.upsert({
        where: { userA_userB: { userA, userB } },
        update: {},
        create: { userA, userB, score },
      });
      return { matched: true, matchId: match.id as string | null };
    })();

    // Step 4: clear my cached deck and send live match events.
    invalidateDiscover(u.id);
    if (result.matched && result.matchId) {
      emitMatchEvent(u.id, toUserId, result.matchId);
      if (demoLikedBack) sendOpener(result.matchId, toUserId, u.id);
    }

    // Step 5: a milestone swipe that did not match anyone gets a random demo match instead.
    let bonusMatch: { matchId: string; userId: string } | null = null;
    if (milestone && !result.matched) {
      const made = await createMilestoneMatch(u.id);
      if (made) {
        bonusMatch = { matchId: made.matchId, userId: made.botId };
        emitMatchEvent(u.id, made.botId, made.matchId);
        sendOpener(made.matchId, made.botId, u.id);
      }
    }

    // Step 6: report what is left after this swipe. Worked out from the numbers we already have, no extra query.
    const used = repeat ? 0 : 1;
    res.json({
      ...result,
      bonusMatch,
      swipesLeft: quota.left === null ? null : Math.max(0, quota.left - used),
      bonusSwipes: Math.max(0, quota.bonusLeft - (spendsBonus ? 1 : 0)),
    });
  } catch (e) {
    next(e);
  }
}
