import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { stripHtml } from '../lib/sanitize.js';
import { BadRequest } from '../lib/errors.js';
import { invalidateDiscover } from '../lib/cache.js';
import { emitBlockChange } from '../sockets/index.js';

export async function postReport(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { targetUserId, reason, details } = req.body as any;
    const row = await prisma.report.create({ data: { reporterId: u.id, targetId: targetUserId, reason, details: stripHtml(details ?? '') } });
    res.json(row);
  } catch (e) { next(e); }
}

/** Blocked users with enough info to render an "Unblock" row. */
export async function listBlocks(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const rows = await prisma.block.findMany({
      where: { blockerId: u.id },
      orderBy: { createdAt: 'desc' },
      include: { blocked: { select: { id: true, name: true, gender: true, profile: { select: { city: true, photos: true } } } } },
    });
    const items = rows.map((b) => ({
      userId: b.blockedId, name: b.blocked.name, gender: b.blocked.gender,
      city: b.blocked.profile?.city ?? null, avatar: b.blocked.profile?.photos?.[0] ?? null, blockedAt: b.createdAt,
    }));
    res.json({ items });
  } catch (e) { next(e); }
}

/** Block takes effect instantly: decks/match lists are recomputed and both sockets are told. */
export async function postBlock(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { targetUserId } = req.body as { targetUserId: string };
    if (targetUserId === u.id) throw BadRequest('You can’t block yourself');
    const row = await prisma.block.upsert({
      where: { blockerId_blockedId: { blockerId: u.id, blockedId: targetUserId } },
      update: {}, create: { blockerId: u.id, blockedId: targetUserId },
    });
    invalidateDiscover(u.id); invalidateDiscover(targetUserId);
    emitBlockChange(u.id, targetUserId, true);
    res.json(row);
  } catch (e) { next(e); }
}

export async function deleteBlock(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const targetUserId = req.params.userId!;
    await prisma.block.deleteMany({ where: { blockerId: u.id, blockedId: targetUserId } });
    invalidateDiscover(u.id); invalidateDiscover(targetUserId);
    emitBlockChange(u.id, targetUserId, false);
    res.status(204).send();
  } catch (e) { next(e); }
}
