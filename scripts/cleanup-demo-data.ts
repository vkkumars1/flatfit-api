/**
 * One-off, safe to re-run:
 *  - remove the old timer-based buddy bots (phone "bot:male" / "bot:female"), replaced by the per-city demo pool
 *  - strip em/en dashes from stored chat messages and bios (product copy rule: no em dashes)
 * Run: npx tsx scripts/cleanup-demo-data.ts
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const clean = (s: string) => s.replace(/\s*[—–]\s*/g, ', ');

const bots = await prisma.user.deleteMany({ where: { phone: { in: ['bot:male', 'bot:female'] } } });
let msgs = 0, bios = 0;
for (const m of await prisma.message.findMany({ where: { OR: [{ text: { contains: '—' } }, { text: { contains: '–' } }] } })) {
  await prisma.message.update({ where: { id: m.id }, data: { text: clean(m.text) } }); msgs++;
}
for (const p of await prisma.profile.findMany({ where: { OR: [{ bio: { contains: '—' } }, { bio: { contains: '–' } }] } })) {
  await prisma.profile.update({ where: { userId: p.userId }, data: { bio: clean(p.bio ?? '') } }); bios++;
}
console.log(`old buddy bots removed: ${bots.count}, messages cleaned: ${msgs}, bios cleaned: ${bios}`);
await prisma.$disconnect();
