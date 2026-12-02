// Request handlers for swipes and live match requests. This is where likes turn into matches.

import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { invalidateDiscover } from '../lib/cache.js';
import {
  isMilestoneSwipe,
  isDemoRequestSwipe,
  sendDemoRequest,
  milestoneLikeBack,
  createMilestoneMatch,
  sendOpener,
  isBotPhone,
  demoOn,
} from '../services/bot.js';
import { swipeQuota, boostQuota, FREE_DAILY_SWIPES, FREE_DAILY_BOOSTS } from '../lib/limits.js';
import { AppError, BadRequest } from '../lib/errors.js';
import { computeScore } from '../services/matching.js';
import { emitMatchEvent, emitLikeReceived, type LikeRequest } from '../sockets/index.js';
import { notifyByEmail } from '../services/email.js';
import { payModeFor } from '../services/payments.js';

/** Builds the match request card for one person: who they are, as shown in the request pop-up. */
function toLikeRequest(
  from: {
    id: string;
    name: string;
    gender: string | null;
    dob: Date | null;
    profile: { city: string | null; occupation: string | null; photos: string[] } | null;
  },
  boosted: boolean,
): LikeRequest {
  return {
    fromUserId: from.id,
    name: from.name.split(' ')[0] ?? from.name,
    gender: from.gender,
    city: from.profile?.city ?? null,
    occupation: from.profile?.occupation ?? null,
    avatar: from.profile?.photos?.[0] ?? null,
    age: from.dob ? Math.floor((Date.now() - from.dob.getTime()) / (365.25 * 86400000)) : null,
    boosted,
  };
}

/** How often a boosted demo flatmate likes you back. Boosting gives a much better chance of a match. */
const BOOST_LIKE_BACK_CHANCE = 0.7;

/**
 * Creates the match between two users if both liked each other, and returns it.
 * Each write is "insert or keep" on a unique key, so no transaction is needed: even if two people like each
 * other at the same moment there is exactly one match.
 */
async function matchIfMutual(meId: string, otherId: string): Promise<string | null> {
  const other = await prisma.swipe.findUnique({
    where: { fromUser_toUser: { fromUser: otherId, toUser: meId } },
  });
  if (!other || other.action === 'PASS') return null;
  const [userA, userB] = meId < otherId ? [meId, otherId] : [otherId, meId];
  const [me, them] = await Promise.all([
    prisma.user.findUnique({ where: { id: meId }, include: { profile: true, lifestyle: true } }),
    prisma.user.findUnique({ where: { id: otherId }, include: { profile: true, lifestyle: true } }),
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
  return match.id;
}

/**
 * POST /swipes: records a like, pass or boost (SUPER).
 * - Normal swipes: 10 free per rolling 24 hours, then bought ones.
 * - Boosts: 2 free per rolling 24 hours, then bought ones. A boost does not use a normal swipe.
 * - A boosted demo flatmate likes back most of the time. A liked or boosted real person who is online gets a live
 *   "wants to match" request they can accept.
 * - The 3rd or 4th swipe, then every 10th, gives a demo match.
 * Returns { matched, matchId, bonusMatch, swipesLeft, bonusSwipes, boostsLeft }.
 */
export async function postSwipe(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { toUserId, action } = req.body as { toUserId: string; action: 'LIKE' | 'PASS' | 'SUPER' };
    if (toUserId === u.id) throw BadRequest('You cannot swipe on yourself');
    const isBoost = action === 'SUPER';

    // Step 1: read everything we need at once: both allowances, whether this is a repeat, and the swipe count.
    const [quota, boosts, repeat, swipesSoFar, target, mine] = await Promise.all([
      swipeQuota(u.id),
      boostQuota(u.id),
      prisma.swipe.findUnique({
        where: { fromUser_toUser: { fromUser: u.id, toUser: toUserId } },
        select: { id: true },
      }),
      // Swipes I really made (gifted demo-match likes are dated 1970 and are left out).
      prisma.swipe.count({ where: { fromUser: u.id, createdAt: { gt: new Date(0) } } }),
      prisma.user.findUnique({ where: { id: toUserId }, select: { phone: true } }),
      prisma.user.findUnique({ where: { id: u.id }, select: { email: true, name: true } }),
    ]);
    if (!target) throw new AppError('NOT_FOUND', 'That person is no longer here', 404);

    // Step 2: check and spend the right allowance. Swiping again on someone you already swiped is free.
    // People who pay real money never spend a bought swipe or boost on a demo flatmate: with bought credits
    // in hand, a demo card is free for them. Bought credits are only used up on real people.
    const freeDemoCard = isBotPhone(target.phone) && payModeFor(mine?.email) === 'live';
    let spendsBonusSwipe = false;
    let spendsBonusBoost = false;
    if (!repeat && isBoost) {
      if (boosts.left <= 0) {
        throw new AppError(
          'BOOST_LIMIT',
          `You've used your ${FREE_DAILY_BOOSTS} free boosts for today`,
          402,
          {
            limit: FREE_DAILY_BOOSTS,
            resetsAt: boosts.resetsAt,
          },
        );
      }
      if (boosts.freeLeft === 0 && !freeDemoCard) {
        // The "> 0" condition makes this safe if two boosts arrive together.
        const spent = await prisma.user.updateMany({
          where: { id: u.id, bonusBoosts: { gt: 0 } },
          data: { bonusBoosts: { decrement: 1 } },
        });
        if (spent.count === 0)
          throw new AppError('BOOST_LIMIT', 'No boosts left', 402, { limit: FREE_DAILY_BOOSTS });
        spendsBonusBoost = true;
      }
    } else if (!repeat) {
      const outOfSwipes = () =>
        new AppError('SWIPE_LIMIT', `You've used your ${FREE_DAILY_SWIPES} free swipes for today`, 402, {
          limit: FREE_DAILY_SWIPES,
          resetsAt: quota.resetsAt,
        });
      if (quota.left !== null && quota.left <= 0) throw outOfSwipes();
      if (quota.left !== null && quota.freeLeft === 0 && !freeDemoCard) {
        const spent = await prisma.user.updateMany({
          where: { id: u.id, bonusSwipes: { gt: 0 } },
          data: { bonusSwipes: { decrement: 1 } },
        });
        if (spent.count === 0) throw outOfSwipes();
        spendsBonusSwipe = true;
      }
    }

    // Step 3: decide whether a demo flatmate likes back: on a milestone swipe (3rd or 4th, then every 10th),
    // or most of the time when they are boosted.
    const totalSwipes = swipesSoFar + (repeat ? 0 : 1);
    // Planned demo matches only happen for demo accounts (see DEMO_USERS).
    const milestone = !repeat && demoOn(mine?.email) && isMilestoneSwipe(totalSwipes, u.id);
    const targetIsDemo = isBotPhone(target.phone);
    const boostWins = isBoost && targetIsDemo && Math.random() < BOOST_LIKE_BACK_CHANCE;
    const demoLikedBack =
      action !== 'PASS' && (milestone || boostWins) && (await milestoneLikeBack(u.id, toUserId));

    // Step 4: save the swipe and create the match if they already liked me back.
    await prisma.swipe.upsert({
      where: { fromUser_toUser: { fromUser: u.id, toUser: toUserId } },
      update: { action },
      create: { fromUser: u.id, toUser: toUserId, action },
    });
    const matchId = action === 'PASS' ? null : await matchIfMutual(u.id, toUserId);
    const result = { matched: !!matchId, matchId };

    // Step 5: clear my cached deck (and theirs, so a liked person sees me near the top) and send live events.
    invalidateDiscover(u.id);
    if (matchId) {
      emitMatchEvent(u.id, toUserId, matchId);
      if (demoLikedBack) sendOpener(matchId, toUserId, u.id);
      // A real person I matched by liking them back: tell them by email too.
      else if (!targetIsDemo) void notifyByEmail(toUserId, 'match', mine?.name ?? 'Someone');
    } else if (action !== 'PASS' && !targetIsDemo) {
      // A real person I liked who has not swiped on me yet: ask them live, if they are online.
      invalidateDiscover(toUserId);
      const theyAnswered = await prisma.swipe.findUnique({
        where: { fromUser_toUser: { fromUser: toUserId, toUser: u.id } },
        select: { id: true },
      });
      if (!theyAnswered) {
        const me = await prisma.user.findUnique({ where: { id: u.id }, include: { profile: true } });
        if (me) {
          // Live pop-up if they are online, and an email so they know even when they are not.
          emitLikeReceived(toUserId, toLikeRequest(me, isBoost));
          void notifyByEmail(toUserId, 'like', me.name);
        }
      }
    }

    // Step 6: a milestone swipe that did not match anyone gets a random demo match instead.
    let bonusMatch: { matchId: string; userId: string } | null = null;
    if (milestone && !result.matched) {
      const made = await createMilestoneMatch(u.id);
      if (made) {
        bonusMatch = { matchId: made.matchId, userId: made.botId };
        emitMatchEvent(u.id, made.botId, made.matchId);
        sendOpener(made.matchId, made.botId, u.id);
      }
    }

    // A demo flatmate sends a match request on the 2nd swipe, then now and then, so the request pop-up
    // can be shown even when no second real person is online.
    if (!repeat && demoOn(mine?.email) && isDemoRequestSwipe(totalSwipes)) {
      const botId = await sendDemoRequest(u.id);
      const bot = botId
        ? await prisma.user.findUnique({ where: { id: botId }, include: { profile: true } })
        : null;
      if (bot) {
        invalidateDiscover(u.id);
        emitLikeReceived(u.id, toLikeRequest(bot, false));
      }
    }

    // Step 7: report what is left, worked out from the numbers we already have (no extra queries).
    // A free demo card (see step 2) leaves the counters as they are once the free allowance is gone.
    const usedSwipe = !repeat && !isBoost && !(freeDemoCard && quota.freeLeft === 0) ? 1 : 0;
    const usedBoost = !repeat && isBoost && !(freeDemoCard && boosts.freeLeft === 0) ? 1 : 0;
    res.json({
      ...result,
      bonusMatch,
      swipesLeft: quota.left === null ? null : Math.max(0, quota.left - usedSwipe),
      bonusSwipes: Math.max(0, quota.bonusLeft - (spendsBonusSwipe ? 1 : 0)),
      boostsLeft: Math.max(0, boosts.left - usedBoost),
      bonusBoosts: Math.max(0, boosts.bonusLeft - (spendsBonusBoost ? 1 : 0)),
    });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /swipes/respond: answers a live match request.
 * Only works if that person really liked or boosted me. Accepting likes them back (which makes the match and tells
 * both phones); declining is a pass. Answering does not cost a swipe.
 */
export async function respondToLike(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { fromUserId, accept } = req.body as { fromUserId: string; accept: boolean };
    const theirLike = await prisma.swipe.findUnique({
      where: { fromUser_toUser: { fromUser: fromUserId, toUser: u.id } },
    });
    if (!theirLike || theirLike.action === 'PASS')
      throw BadRequest('There is no match request from this person');
    await prisma.swipe.upsert({
      where: { fromUser_toUser: { fromUser: u.id, toUser: fromUserId } },
      update: { action: accept ? 'LIKE' : 'PASS' },
      create: { fromUser: u.id, toUser: fromUserId, action: accept ? 'LIKE' : 'PASS' },
    });
    invalidateDiscover(u.id);
    const matchId = accept ? await matchIfMutual(u.id, fromUserId) : null;
    if (matchId) {
      emitMatchEvent(u.id, fromUserId, matchId);
      const from = await prisma.user.findUnique({ where: { id: fromUserId }, select: { phone: true } });
      // A demo flatmate says hi first; a real person gets an email that I accepted.
      if (isBotPhone(from?.phone)) sendOpener(matchId, fromUserId, u.id);
      else {
        const me = await prisma.user.findUnique({ where: { id: u.id }, select: { name: true } });
        void notifyByEmail(fromUserId, 'match', me?.name ?? 'Someone');
      }
    }
    res.json({ matched: !!matchId, matchId });
  } catch (e) {
    next(e);
  }
}

/**
 * GET /swipes/requests: match requests waiting for my answer. These are people who liked or boosted me
 * and whom I have not swiped yet, newest first. The app shows them as a stack when it opens.
 */
export async function getLikeRequests(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const [answered, blocks] = await Promise.all([
      prisma.swipe.findMany({ where: { fromUser: u.id }, select: { toUser: true } }),
      prisma.block.findMany({
        where: { OR: [{ blockerId: u.id }, { blockedId: u.id }] },
        select: { blockerId: true, blockedId: true },
      }),
    ]);
    const skip = [...answered.map((s) => s.toUser), ...blocks.flatMap((b) => [b.blockerId, b.blockedId])];
    const likes = await prisma.swipe.findMany({
      where: { toUser: u.id, action: { in: ['LIKE', 'SUPER'] }, fromUser: { notIn: skip } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    const people = await prisma.user.findMany({
      where: { id: { in: likes.map((l) => l.fromUser) } },
      include: { profile: true },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    const items = likes.flatMap((l) => {
      const from = byId.get(l.fromUser);
      return from ? [toLikeRequest(from, l.action === 'SUPER')] : [];
    });
    res.json({ items });
  } catch (e) {
    next(e);
  }
}
