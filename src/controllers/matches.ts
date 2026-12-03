// Request handlers for matches: the match list, compatibility details and chat messages.

import { pushMessage } from '../services/push.js';
import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { computeScore, reasons } from '../services/matching.js';
import { stripHtml } from '../lib/sanitize.js';
import { NotFound, Forbidden } from '../lib/errors.js';
import { maybeBotReply } from '../services/bot.js';
import { emitMessage } from '../sockets/index.js';

// Returns the ids of users this user blocked or was blocked by. Matches with them are hidden on both sides.
async function blockedIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.block.findMany({ where: { OR: [{ blockerId: userId }, { blockedId: userId }] } });
  return new Set(rows.map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId)));
}

// Loads a match and makes sure the user is one of its two members. Answers 404 otherwise.
async function assertMember(matchId: string, userId: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId } });
  if (!m || (m.userA !== userId && m.userB !== userId)) throw NotFound('Match not found');
  return m;
}

/**
 * GET /matches: lists my latest 50 matches with the other user, the last message and the unread count.
 * Matches with blocked users are left out.
 */
export async function listMatches(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const matches = await prisma.match.findMany({
      where: { OR: [{ userA: u.id }, { userB: u.id }] },
      orderBy: { createdAt: 'desc' },
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 } },
      take: 50,
    });
    const hidden = await blockedIds(u.id);
    const visible = matches.filter((m) => !hidden.has(m.userA === u.id ? m.userB : m.userA));
    // Load everyone at once and count unread messages per match in one grouped query,
    // instead of two queries for every match (that got slow with many matches).
    const otherIds = visible.map((m) => (m.userA === u.id ? m.userB : m.userA));
    const [others, unreadRows] = await Promise.all([
      prisma.user.findMany({ where: { id: { in: otherIds } }, include: { profile: true } }),
      prisma.message.groupBy({
        by: ['matchId'],
        where: { matchId: { in: visible.map((m) => m.id) }, senderId: { not: u.id }, readAt: null },
        _count: { _all: true },
      }),
    ]);
    const othersById = new Map(others.map((o) => [o.id, o]));
    const unreadByMatch = new Map(unreadRows.map((r) => [r.matchId, r._count._all]));
    const items = await Promise.all(
      visible.map(async (m) => {
        const otherId = m.userA === u.id ? m.userB : m.userA;
        const other = othersById.get(otherId);
        const unread = unreadByMatch.get(m.id) ?? 0;
        return {
          matchId: m.id,
          otherUser: {
            id: other?.id,
            name: other?.name,
            gender: other?.gender ?? null,
            age: other?.dob
              ? Math.floor((Date.now() - new Date(other.dob).getTime()) / (365.25 * 86400000))
              : null,
            city: other?.profile?.city,
            occupation: other?.profile?.occupation,
            avatar: other?.profile?.photos?.[0] ?? null,
          },
          score: m.score,
          lastMessage: m.messages[0] ?? null,
          unreadCount: unread,
        };
      }),
    );
    res.json({ items, nextCursor: null });
  } catch (e) {
    next(e);
  }
}

/** GET /matches/:id/compatibility: returns the score, the score breakdown, and the good and bad points for a match. */
export async function getCompatibility(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const match = await assertMember(req.params.id!, u.id);
    const [a, b] = await Promise.all([
      prisma.user.findUnique({ where: { id: match.userA }, include: { profile: true, lifestyle: true } }),
      prisma.user.findUnique({ where: { id: match.userB }, include: { profile: true, lifestyle: true } }),
    ]);
    if (!a?.profile || !a.lifestyle || !b?.profile || !b.lifestyle) throw NotFound('Profiles incomplete');
    const x = {
      ...a.lifestyle,
      city: a.profile.city,
      budgetMin: a.profile.budgetMin,
      budgetMax: a.profile.budgetMax,
    };
    const y = {
      ...b.lifestyle,
      city: b.profile.city,
      budgetMin: b.profile.budgetMin,
      budgetMax: b.profile.budgetMax,
    };
    const { score, breakdown } = computeScore(x as any, y as any);
    const r = reasons(breakdown);
    res.json({ score, breakdown, reasons: { good: r.good, bad: r.bad } });
  } catch (e) {
    next(e);
  }
}

/**
 * GET /matches/:id/messages: returns 20 messages per page.
 * We load newest first for the cursor, then reverse so the page reads oldest to newest.
 */
export async function listMessages(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    await assertMember(req.params.id!, u.id);
    const cursor = req.query.cursor as string | undefined;
    const items = await prisma.message.findMany({
      where: { matchId: req.params.id! },
      orderBy: { createdAt: 'desc' },
      take: 20,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    const nextCursor = items.length === 20 ? items[items.length - 1]?.id : null;
    res.json({ items: items.reverse(), nextCursor });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /matches/:id/messages: saves a message and sends it live to the other user.
 * If the other user is a demo flatmate, a reply is started in the background.
 */
export async function postMessage(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    // The two checks don't depend on each other, so they run at the same time (one database wait, not two).
    const [match, blocked] = await Promise.all([assertMember(req.params.id!, u.id), blockedIds(u.id)]);
    const otherId = match.userA === u.id ? match.userB : match.userA;
    if (blocked.has(otherId)) throw Forbidden('You can’t message this person');
    const text = stripHtml(String((req.body as any).text)).slice(0, 1000);
    const msg = await prisma.message.create({ data: { matchId: match.id, senderId: u.id, text } });
    emitMessage(otherId, msg);
    void pushMessage(otherId, u.id, text);
    void maybeBotReply(match.id, otherId, u.id, text);
    res.json(msg);
  } catch (e) {
    next(e);
  }
}
