/**
 * One-off data fix (safe to re-run):
 *  1. strip randomuser.me stock faces from profiles -> frontend shows avatars instead
 *  2. normalize User.gender to "male" / "female" so discover can filter strictly
 * Run: npx tsx scripts/normalize-gender-avatars.ts
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { normGender } from '../src/lib/gender.js';

const prisma = new PrismaClient();

const profiles = await prisma.profile.findMany({ where: { photos: { isEmpty: false } }, select: { userId: true, photos: true } });
let stripped = 0;
for (const p of profiles) {
  const kept = p.photos.filter((url) => !url.includes('randomuser.me'));
  if (kept.length !== p.photos.length) { await prisma.profile.update({ where: { userId: p.userId }, data: { photos: kept } }); stripped++; }
}

const users = await prisma.user.findMany({ select: { id: true, gender: true } });
let fixed = 0;
for (const u of users) {
  const g = normGender(u.gender);
  if (g !== u.gender) { await prisma.user.update({ where: { id: u.id }, data: { gender: g } }); fixed++; }
}

console.log(`profiles stripped of stock photos: ${stripped}, genders normalized: ${fixed}`);
console.log('gender counts:', await prisma.user.groupBy({ by: ['gender'], _count: true }));
await prisma.$disconnect();
