import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { getUserFull } from '../repositories/user.js';
import { stripHtml } from '../lib/sanitize.js';
import { supabase, ALLOWED_MIME, MAX_UPLOAD_BYTES } from '../lib/supabase.js';
import { env } from '../config/env.js';
import { randomUUID } from 'node:crypto';
import { BadRequest } from '../lib/errors.js';
import { invalidateDiscover } from '../lib/cache.js';
import { broadcastDiscoverRefresh } from '../sockets/index.js';
import { logger } from '../lib/logger.js';

export async function getMe(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const full = await getUserFull(u.id);
    if (!full) throw BadRequest('User missing');
    const v = (type: string) => full.verifications.find((x) => x.type === type)?.status ?? 'NONE';
    res.json({
      user: { id: full.id, name: full.name, phone: full.phone, email: full.email, role: full.role, plan: full.plan, gender: full.gender, dob: full.dob },
      profile: full.profile ?? null,
      lifestyle: full.lifestyle ?? null,
      dealBreakers: full.dealBreakers.map(({ key, value }) => ({ key, value })),
      verification: { phone: v('PHONE'), email: v('EMAIL'), selfie: v('SELFIE') },
      plan: full.plan,
    });
  } catch (e) { next(e); }
}

export async function putProfile(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const body = req.body as any;
    // why: external http(s) URLs (seed/demo CDN images) bypass folder check.
    // Only enforce IDOR ownership on Supabase-style upload paths (profile|selfie|listing/<userId>/...).
    for (const p of body.photos ?? []) {
      const s = String(p);
      if (s.startsWith('http://') || s.startsWith('https://')) continue;
      if (!s.includes(`/${u.id}/`)) throw BadRequest('Photo path must be in your folder');
    }
    const data = {
      bio: stripHtml(body.bio ?? ''),
      city: body.city, budgetMin: body.budgetMin, budgetMax: body.budgetMax,
      moveInDate: new Date(body.moveInDate),
      occupation: body.occupation, mode: body.mode, photos: body.photos ?? [],
    };
    await prisma.user.update({ where: { id: u.id }, data: { name: body.name, gender: body.gender, dob: new Date(body.dob) } });
    await prisma.profile.upsert({ where: { userId: u.id }, update: data, create: { userId: u.id, ...data } });
    invalidateDiscover(); broadcastDiscoverRefresh(u.id); // why: friend who just finished onboarding appears in open decks immediately
    res.json({ ok: true });
  } catch (e) { next(e); }
}

export async function putLifestyle(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const data = req.body;
    await prisma.lifestyle.upsert({ where: { userId: u.id }, update: data, create: { userId: u.id, ...data } });
    invalidateDiscover(); broadcastDiscoverRefresh(u.id);
    res.json({ ok: true });
  } catch (e) { next(e); }
}

export async function putDealBreakers(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const list = req.body as { key: string; value: string }[];
    await prisma.$transaction([
      prisma.dealBreaker.deleteMany({ where: { userId: u.id } }),
      prisma.dealBreaker.createMany({ data: list.map((d) => ({ userId: u.id, key: d.key, value: d.value })) }),
    ]);
    res.json({ ok: true });
  } catch (e) { next(e); }
}

export async function postUploadUrl(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { fileType, fileSize, purpose } = req.body as { fileType: string; fileSize: number; purpose: 'profile'|'selfie'|'listing' };
    if (!ALLOWED_MIME.includes(fileType)) throw BadRequest('Unsupported file type');
    if (fileSize > MAX_UPLOAD_BYTES) throw BadRequest('File too large');
    const ext = fileType.split('/')[1] ?? 'bin';
    const bucket = purpose === 'selfie' ? env.SUPABASE_PRIVATE_BUCKET : env.SUPABASE_BUCKET;
    const path = `${purpose}/${u.id}/${randomUUID()}.${ext}`;
    let { data, error } = await supabase().storage.from(bucket).createSignedUploadUrl(path);
    // why: fresh Supabase projects have no buckets; create on first upload instead of failing forever.
    if (error && /not found/i.test(error.message)) {
      await supabase().storage.createBucket(bucket, { public: purpose !== 'selfie', fileSizeLimit: MAX_UPLOAD_BYTES, allowedMimeTypes: ALLOWED_MIME });
      ({ data, error } = await supabase().storage.from(bucket).createSignedUploadUrl(path));
    }
    if (error || !data) {
      logger.error({ bucket, err: error?.message }, 'createSignedUploadUrl failed');
      throw BadRequest('Failed to create upload url');
    }
    const publicUrl = purpose === 'selfie' ? '' : supabase().storage.from(bucket).getPublicUrl(path).data.publicUrl;
    res.json({ uploadUrl: data.signedUrl, path, publicUrl });
  } catch (e) { next(e); }
}

/** Save discover filters so they survive refreshes and devices; the user's deck is rebuilt on next fetch. */
export async function putFilters(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const profile = await prisma.profile.findUnique({ where: { userId: u.id }, select: { userId: true } });
    if (!profile) throw BadRequest('Finish your profile before setting filters');
    await prisma.profile.update({ where: { userId: u.id }, data: { filters: req.body } });
    invalidateDiscover(u.id);
    res.json({ filters: req.body });
  } catch (e) { next(e); }
}
