import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { normGender } from '../lib/gender.js';
import { emitMatchEvent, emitMessage, emitTyping } from '../sockets/index.js';

/**
 * Demo "buddy" match: after a user has been swiping for a minute, a same-gender
 * buddy matches them and chats back like a person (typing indicator, delay, emojis).
 * Bots are normal User rows whose phone starts with BOT_PHONE_PREFIX, so no schema change.
 */
export const BOT_PHONE_PREFIX = 'bot:';
const BOT_MATCH_DELAY_MS = 60_000;

const BOTS = {
  male:   { name: 'Kabir Malhotra', occupation: 'Product designer', bio: 'Chai > coffee ☕ Weekend trekker, weekday early riser. Clean kitchen = happy me.' },
  female: { name: 'Ananya Iyer',    occupation: 'Data analyst',     bio: 'Plant mom 🌿 Loves cooking on Sundays, quiet weeknights, and long walks.' },
} as const;

// ponytail: in-memory timers, a restart drops pending buddy matches; move to a job queue if that matters.
const pending = new Map<string, NodeJS.Timeout>();

export const isBotPhone = (phone: string | null | undefined) => !!phone?.startsWith(BOT_PHONE_PREFIX);

/** Find or create the buddy for a gender, placed in the user's city so compatibility looks real. */
async function ensureBot(gender: 'male' | 'female', city: string) {
  const spec = BOTS[gender];
  const phone = `${BOT_PHONE_PREFIX}${gender}`;
  const bot = await prisma.user.upsert({
    where: { phone },
    update: {},
    create: { phone, name: spec.name, gender, dob: new Date(gender === 'male' ? '1999-04-12' : '2000-08-23') },
  });
  const profile = { city, bio: spec.bio, budgetMin: 12000, budgetMax: 35000, moveInDate: new Date(Date.now() + 14 * 86400000), occupation: spec.occupation, mode: 'NEEDS_FLAT' as const, photos: [] as string[] };
  await prisma.profile.upsert({ where: { userId: bot.id }, update: { city }, create: { userId: bot.id, ...profile } });
  await prisma.lifestyle.upsert({
    where: { userId: bot.id },
    update: {},
    create: { userId: bot.id, sleepTime: 1380, wakeTime: 420, cleanliness: 4, smoking: false, drinking: false, pets: false, diet: 'ANY', guestsLevel: 2, noiseLevel: 2, cooking: true },
  });
  return bot;
}

/** Called on every swipe; arms a one-shot timer per user that creates the buddy match. */
export function scheduleBotMatch(userId: string): void {
  if (pending.has(userId)) return;
  pending.set(userId, setTimeout(() => {
    void createBotMatch(userId)
      .catch((err) => logger.error({ err, userId }, 'bot match failed'))
      .finally(() => pending.delete(userId));
  }, BOT_MATCH_DELAY_MS));
}

async function createBotMatch(userId: string) {
  const me = await prisma.user.findUnique({ where: { id: userId }, include: { profile: true } });
  const g = normGender(me?.gender);
  if (!me?.profile?.city) return;
  const bot = await ensureBot(g === 'female' ? 'female' : 'male', me.profile.city);

  // why: one buddy per user, and never resurrect a buddy the user has blocked.
  const blocked = await prisma.block.findFirst({ where: { OR: [{ blockerId: userId, blockedId: bot.id }, { blockerId: bot.id, blockedId: userId }] } });
  if (blocked) return;
  const [userA, userB] = userId < bot.id ? [userId, bot.id] : [bot.id, userId];
  const existing = await prisma.match.findUnique({ where: { userA_userB: { userA, userB } } });
  if (existing) return;

  const match = await prisma.match.create({ data: { userA, userB, score: 82 + Math.floor(Math.random() * 14) } });
  emitMatchEvent(userId, bot.id, match.id);
  // why: the buddy breaks the ice a few seconds later, like a real match would.
  setTimeout(() => void sendBotMessage(match.id, bot.id, userId, pick(OPENERS)), 4000);
}

/** Hook for postMessage: if the other side is a bot, reply after a human-ish pause. */
export async function maybeBotReply(matchId: string, otherId: string, toUserId: string, text: string) {
  const other = await prisma.user.findUnique({ where: { id: otherId }, select: { phone: true } });
  if (!isBotPhone(other?.phone)) return;
  const reply = replyFor(text);
  setTimeout(() => void sendBotMessage(matchId, otherId, toUserId, reply), 800 + Math.random() * 1200);
}

async function sendBotMessage(matchId: string, botId: string, toUserId: string, text: string) {
  try {
    // why: "typing…" for roughly the time a person would take to type the reply.
    const typingMs = Math.min(4500, 900 + text.length * 45);
    const tick = setInterval(() => emitTyping(toUserId, matchId, botId), 1200);
    emitTyping(toUserId, matchId, botId);
    await new Promise((r) => setTimeout(r, typingMs));
    clearInterval(tick);
    const msg = await prisma.message.create({ data: { matchId, senderId: botId, text } });
    emitMessage(toUserId, msg);
  } catch (err) { logger.error({ err, matchId }, 'bot message failed'); }
}

// --- reply picking: tiny keyword router, falls back to friendly small talk ---

const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;

const OPENERS = [
  'heyy 👋 we matched! your profile seemed super chill 😄',
  'hiii 😊 finally someone with similar vibes! how’s the flat hunt going?',
  'hey hey 👋 saw we matched, are you still looking for a place?',
] as const;

// First matching rule wins, so topics come before greetings/generic questions.
const RULES: [RegExp, readonly string[]][] = [
  [/\b(rent|budget|price|cost|money|₹|k\b)/i, ['I’m flexible around 15-30k tbh 💸 what are you thinking?', 'budget wise I’m okay splitting things 50/50 🤝', 'rent’s brutal these days 😅 but we can figure it out!']],
  [/\b(clean|tidy|mess|dishes)/i, ['I’m pretty tidy ngl 🧹 dishes don’t stay in the sink overnight 😌', 'cleanliness matters a lot to me ✨ maybe a weekly roster?']],
  [/\b(cook|food|eat|veg|non-?veg|dinner|lunch)/i, ['I love cooking on weekends 🍳 you’re welcome to join 😋', 'mostly veg but totally fine with whatever you cook 🥗🍗', 'maggi at 2am counts as cooking right? 😂']],
  [/\b(sleep|night|morning|wake|late)/i, ['I’m usually asleep by 11ish 😴 early mornings for gym', 'night owl on weekends, sensible on weekdays 🦉😅']],
  [/\b(pet|dog|cat)/i, ['omg I love pets 🐶🐱 do you have one?', 'pets are totally fine with me 🐾']],
  [/\b(smoke|drink|party|guests?)/i, ['I don’t smoke 🚭 occasional drinks with friends is cool though 🍻', 'small get-togethers are fine, just not every night 😅']],
  [/\b(where|location|area|city)/i, ['I’m looking around the same area as you 📍 close to the metro would be ideal', 'somewhere central would be perfect 🚇']],
  [/\b(meet|call|visit|see)/i, ['sure! maybe coffee this weekend? ☕', 'yes let’s do it 🙌 a quick video call first?']],
  [/\b(thanks|thank you|thx|ty)\b/i, ['anytime 😊', 'no worries at all 🙌']],
  [/\b(bye|gtg|later|good ?night|gn)\b/i, ['byee 👋 talk soon!', 'good night 🌙 ttyl!']],
  // why: greeting only wins when nothing more specific was asked ("hey, what's your budget?").
  [/\b(hi|hey|hello|hii+|yo|namaste)\b/i, ['heyy 😄 how’s your day going?', 'hello hello 👋 what’s up?', 'hiii 😊 nice to hear from you!']],
  [/\?\s*$/, ['hmm good question 🤔 I’d say yes mostly!', 'honestly depends, what about you? 😄', 'haha I was about to ask you the same 😂']],
];

const FALLBACK = ['haha true 😂', 'that’s nice 😊 tell me more!', 'ooh interesting 👀', 'same here honestly 🙌', 'love that ✨', 'lol fair enough 😄', 'makes sense 👍 what else are you looking for in a flatmate?'] as const;

export function replyFor(text: string): string {
  if (/^\p{Extended_Pictographic}+$/u.test(text.trim())) return pick(['😂😂', '🙌', '😄', '❤️']);
  for (const [re, replies] of RULES) if (re.test(text)) return pick(replies);
  return pick(FALLBACK);
}
