import { prisma } from '../lib/prisma.js';
import { normGender, isBinaryGender } from '../lib/gender.js';
import { BOT_PHONE_PREFIX } from '../services/bot.js';

// why: a single query grabs every piece the matching engine needs.
export async function loadCandidatePool(userId: string, city?: string) {
  const [me, blocks, blockedBy, swipes] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, include: { profile: true, lifestyle: true, dealBreakers: true } }),
    prisma.block.findMany({ where: { blockerId: userId }, select: { blockedId: true } }),
    prisma.block.findMany({ where: { blockedId: userId }, select: { blockerId: true } }),
    prisma.swipe.findMany({ where: { fromUser: userId }, select: { toUser: true } }),
  ]);
  if (!me || !me.profile || !me.lifestyle) return { me: null, candidates: [] as any[] };

  const excluded = new Set<string>([userId, ...blocks.map((b) => b.blockedId), ...blockedBy.map((b) => b.blockerId), ...swipes.map((s) => s.toUser)]);

  const candidates = await prisma.user.findMany({
    where: {
      id: { notIn: Array.from(excluded) },
      profile: { city: city ?? me.profile.city },
      // why: strict same-gender deck (product rule); bots only arrive via the timed bot match.
      ...(isBinaryGender(normGender(me.gender)) ? { gender: { in: genderAliases(normGender(me.gender)) } } : {}),
      NOT: { phone: { startsWith: BOT_PHONE_PREFIX } },
    },
    // why: newest profiles first so a friend who just signed up shows up at the top of the deck.
    orderBy: { createdAt: 'desc' },
    include: { profile: true, lifestyle: true, dealBreakers: true },
    take: 200,
  });

  return { me, candidates };
}

// why: older rows may still hold "Man"/"Woman"; match both spellings until scripts/normalize-gender-avatars.ts has run.
function genderAliases(g: string): string[] {
  return g === 'male' ? ['male', 'Male', 'Man', 'man'] : ['female', 'Female', 'Woman', 'woman'];
}
