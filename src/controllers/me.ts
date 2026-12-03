// Request handlers for the logged-in user's own data: profile, lifestyle, deal-breakers, photo uploads and filters.

import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { getUserFull } from '../repositories/user.js';
import { stripHtml } from '../lib/sanitize.js';
import { supabase, ALLOWED_MIME, MAX_UPLOAD_BYTES } from '../lib/supabase.js';
import { env } from '../config/env.js';
import { randomUUID } from 'node:crypto';
import { BadRequest } from '../lib/errors.js';
import { invalidateDiscover } from '../lib/cache.js';
import { effectivePlan } from '../lib/limits.js';
import { normGender } from '../lib/gender.js';
import { broadcastDiscoverRefresh } from '../sockets/index.js';
import { logger } from '../lib/logger.js';
import { endAllSessions } from '../services/auth.js';
import { sendVerifyEmail } from './auth.js';

/** GET /me: returns my user, profile, lifestyle, deal-breakers, verification status and plan. */
export async function getMe(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const full = await getUserFull(u.id);
    if (!full) throw BadRequest('User missing');
    // Finds the status of one verification type, or "NONE" if there is none.
    const v = (type: string) => full.verifications.find((x) => x.type === type)?.status ?? 'NONE';
    res.json({
      user: {
        id: full.id,
        name: full.name,
        phone: full.phone,
        email: full.email,
        emailVerified: full.emailVerified,
        role: full.role,
        plan: effectivePlan(full),
        planExpiresAt: full.planExpiresAt,
        bonusSwipes: full.bonusSwipes,
        gender: full.gender,
        dob: full.dob,
      },
      profile: full.profile ?? null,
      lifestyle: full.lifestyle ?? null,
      dealBreakers: full.dealBreakers.map(({ key, value }) => ({ key, value })),
      verification: { phone: v('PHONE'), email: v('EMAIL'), selfie: v('SELFIE') },
      plan: effectivePlan(full),
    });
  } catch (e) {
    next(e);
  }
}

/** PUT /me/profile: saves name, gender, birth date and the profile fields. */
export async function putProfile(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const body = req.body as any;
    // Step 1: make sure every uploaded photo path is in this user's own folder, so nobody can claim another user's files.
    // Full http(s) URLs (seed and demo images on a CDN) skip this check.
    // We only check Supabase upload paths like profile/<userId>/...
    for (const p of body.photos ?? []) {
      const s = String(p);
      if (s.startsWith('http://') || s.startsWith('https://')) continue;
      if (!s.includes(`/${u.id}/`)) throw BadRequest('Photo path must be in your folder');
    }
    // Step 2: save the user fields and the profile.
    const data = {
      bio: stripHtml(body.bio ?? ''),
      city: body.city,
      budgetMin: body.budgetMin,
      budgetMax: body.budgetMax,
      moveInDate: new Date(body.moveInDate),
      occupation: body.occupation,
      mode: body.mode,
      photos: body.photos ?? [],
    };
    await prisma.user.update({
      where: { id: u.id },
      data: { name: body.name, gender: body.gender, dob: new Date(body.dob) },
    });
    await prisma.profile.upsert({ where: { userId: u.id }, update: data, create: { userId: u.id, ...data } });
    // Step 3: clear every cached deck. If this person is already visible in decks (lifestyle saved),
    // tell open apps in the same city and gender to refresh, so profile edits show up right away.
    invalidateDiscover();
    const visible = await prisma.lifestyle.findUnique({ where: { userId: u.id }, select: { userId: true } });
    if (visible) broadcastDiscoverRefresh(u.id, data.city, normGender(body.gender));
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

/** PUT /me/lifestyle: saves lifestyle answers and refreshes everyone's discover decks. */
export async function putLifestyle(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const data = req.body;
    await prisma.lifestyle.upsert({
      where: { userId: u.id },
      update: data,
      create: { userId: u.id, ...data },
    });
    // Saving the lifestyle is what makes a new person show up in decks: tell open apps in the same
    // city and gender, so a friend who just finished onboarding appears right away.
    invalidateDiscover();
    const me = await prisma.user.findUnique({
      where: { id: u.id },
      select: { gender: true, profile: { select: { city: true } } },
    });
    broadcastDiscoverRefresh(u.id, me?.profile?.city ?? null, normGender(me?.gender));
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

/** PUT /me/deal-breakers: replaces all my deal-breakers in one transaction. */
export async function putDealBreakers(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const list = req.body as { key: string; value: string }[];
    await prisma.$transaction([
      prisma.dealBreaker.deleteMany({ where: { userId: u.id } }),
      prisma.dealBreaker.createMany({
        data: list.map((d) => ({ userId: u.id, key: d.key, value: d.value })),
      }),
    ]);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
}

/**
 * POST /me/photos/upload-url: gives the app a signed URL to upload one photo straight to Supabase.
 * Selfies go to the private bucket. Other photos go to the public bucket and also get a public URL.
 */
export async function postUploadUrl(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    const { fileType, fileSize, purpose } = req.body as {
      fileType: string;
      fileSize: number;
      purpose: 'profile' | 'selfie' | 'listing';
    };
    if (!ALLOWED_MIME.includes(fileType)) throw BadRequest('Unsupported file type');
    if (fileSize > MAX_UPLOAD_BYTES) throw BadRequest('File too large');
    // Build a unique path inside the user's own folder.
    const ext = fileType.split('/')[1] ?? 'bin';
    const bucket = purpose === 'selfie' ? env.SUPABASE_PRIVATE_BUCKET : env.SUPABASE_BUCKET;
    const path = `${purpose}/${u.id}/${randomUUID()}.${ext}`;
    let { data, error } = await supabase().storage.from(bucket).createSignedUploadUrl(path);
    // A new Supabase project has no buckets yet, so we create the bucket on the first upload instead of failing every time.
    if (error && /not found/i.test(error.message)) {
      await supabase().storage.createBucket(bucket, {
        public: purpose !== 'selfie',
        fileSizeLimit: MAX_UPLOAD_BYTES,
        allowedMimeTypes: ALLOWED_MIME,
      });
      ({ data, error } = await supabase().storage.from(bucket).createSignedUploadUrl(path));
    }
    if (error || !data) {
      logger.error({ bucket, err: error?.message }, 'createSignedUploadUrl failed');
      throw BadRequest('Failed to create upload url');
    }
    const publicUrl =
      purpose === 'selfie' ? '' : supabase().storage.from(bucket).getPublicUrl(path).data.publicUrl;
    res.json({ uploadUrl: data.signedUrl, path, publicUrl });
  } catch (e) {
    next(e);
  }
}

/**
 * PUT /me/filters: saves discover filters on the profile, so they last across refreshes and devices.
 * The user's deck is rebuilt on the next fetch.
 */
export async function putFilters(req: Request, res: Response, next: NextFunction) {
  try {
    const u = (req as any).user;
    // One write instead of read-then-write: updateMany matches 0 rows when there is no profile yet.
    const { count } = await prisma.profile.updateMany({ where: { userId: u.id }, data: { filters: req.body } });
    if (!count) throw BadRequest('Finish your profile before setting filters');
    invalidateDiscover(u.id);
    res.json({ filters: req.body });
  } catch (e) {
    next(e);
  }
}

/** POST /me/verify-email: sends the "confirm your email" link again. */
export async function postResendVerify(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await prisma.user.findUnique({ where: { id: (req as any).user.id } });
    if (!user?.email) throw BadRequest('No email on this account');
    if (user.emailVerified) return void res.json({ sent: false, verified: true });
    const sent = await sendVerifyEmail(user);
    res.json({ sent, verified: false });
  } catch (e) {
    next(e);
  }
}

/**
 * DELETE /me: deletes the account and everything that belongs to it (profile, swipes, matches, chats,
 * payments: the database cascades), then logs out every device.
 */
export async function deleteMe(req: Request, res: Response, next: NextFunction) {
  try {
    const id = (req as any).user.id as string;
    await endAllSessions(id);
    // An admin who reviewed verifications is referenced without cascade; detach before deleting.
    await prisma.verification.updateMany({ where: { reviewedBy: id }, data: { reviewedBy: null } });
    await prisma.user.delete({ where: { id } });
    res.status(204).send();
  } catch (e) {
    next(e);
  }
}
