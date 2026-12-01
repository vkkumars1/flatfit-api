// Request handlers for the flat agreement: the house rules two matched users write and accept together.

import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { NotFound } from '../lib/errors.js';
import { isBotPhone } from '../services/bot.js';
import { emitAgreement } from '../sockets/index.js';

// Loads a match and makes sure the user is one of its two members.
// We answer 404 (not 403) so outsiders cannot tell if a match exists.
async function assertMember(matchId: string, userId: string) {
  const m = await prisma.match.findUnique({ where: { id: matchId } });
  if (!m || (m.userA !== userId && m.userB !== userId)) throw NotFound('Match not found');
  return m;
}

/** GET /matches/:id/agreement: returns the agreement for a match, or null if there is none yet. */
export async function getAgreement(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const match = await assertMember(req.params.id!, u.id);
    const a = await prisma.agreement.findUnique({ where: { matchId: match.id } });
    res.json(a ?? null);
  } catch (e) {
    next(e);
  }
}

/** True when two rule lists hold the same rules, in any order. */
export function sameRules(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  const x = [...a].map(String).sort();
  const y = [...b].map(String).sort();
  return x.every((v, i) => v === y[i]);
}

/**
 * POST /matches/:id/agreement: creates or replaces the house rules for a match.
 * Changing the rules clears both acceptances (nobody is bound to rules they have not seen). Saving the same
 * rules again keeps them, so the second person's "Save and accept" does not undo the first person's.
 * The other person's screen gets the rules live.
 */
export async function upsertAgreement(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const match = await assertMember(req.params.id!, u.id);
    const { rules } = req.body as any;
    const current = await prisma.agreement.findUnique({ where: { matchId: match.id } });
    const changed = !current || !sameRules(current.rules, rules);
    const a = await prisma.agreement.upsert({
      where: { matchId: match.id },
      update: changed ? { rules, acceptedByA: false, acceptedByB: false } : {},
      create: { matchId: match.id, rules },
    });
    if (changed) emitAgreement(match.userA === u.id ? match.userB : match.userA, a);
    res.json(a);
  } catch (e) {
    next(e);
  }
}

/**
 * PUT /agreements/:id/accept: marks the agreement as accepted by the caller.
 * The other user gets a live update.
 */
export async function acceptAgreement(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const a = await prisma.agreement.findUnique({ where: { id: req.params.id! }, include: { match: true } });
    if (!a) throw NotFound('Agreement not found');
    const match = a.match;
    if (match.userA !== u.id && match.userB !== u.id) throw NotFound('Agreement not found');
    // Step 1: work out which side the caller is and set their accepted flag.
    const otherId = match.userA === u.id ? match.userB : match.userA;
    const patch: any = match.userA === u.id ? { acceptedByA: true } : { acceptedByB: true };
    // Step 2: demo flatmates always agree to the house rules, so the demo can reach "officially flatmates".
    const other = await prisma.user.findUnique({ where: { id: otherId }, select: { phone: true } });
    if (isBotPhone(other?.phone)) Object.assign(patch, { acceptedByA: true, acceptedByB: true });
    // Step 3: save and tell the other user.
    const out = await prisma.agreement.update({ where: { id: a.id }, data: patch });
    emitAgreement(otherId, out); // The other phone updates its status, and celebrates when both have accepted.
    res.json(out);
  } catch (e) {
    next(e);
  }
}
