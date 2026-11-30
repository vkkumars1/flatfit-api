import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { emitMessage, emitRead, emitTyping } from '../sockets/index.js';
import { composeChatReply, type Persona } from './chat-engine.js';
import { llmReply } from './chat-llm.js';

/**
 * Demo flatmates.
 *
 * - Every city + gender deck is topped up with DEMO_POOL_SIZE demo profiles (cartoon avatars, no photos),
 *   created lazily the first time someone in that city/gender opens discover.
 * - After a user has been swiping for AUTO_MATCH_AFTER_MS, their next right swipe on a demo flatmate
 *   is a guaranteed match (once per user), so a live demo always shows a match landing.
 * - Demo flatmates chat back like a person: read receipt, typing indicator, a pause, casual replies with emojis.
 *
 * Demo users are ordinary User rows whose phone starts with BOT_PHONE_PREFIX, so no schema change is needed.
 */
export const BOT_PHONE_PREFIX = 'bot:';
export const DEMO_POOL_SIZE = 8;
const AUTO_MATCH_AFTER_MS = 60_000;

export const isBotPhone = (phone: string | null | undefined) => !!phone?.startsWith(BOT_PHONE_PREFIX);

type DemoSeed = { name: string; job: string; bio: string; age: number; clean: number; sleep: number; wake: number; smoking: boolean; drinking: boolean; pets: boolean; cooking: boolean; guests: number; noise: number; diet: string };

const PERSONAS: Record<'male' | 'female', DemoSeed[]> = {
  male: [
    { name: 'Arjun Mehta', job: 'Backend developer', bio: 'Gym at 7, laptop by 10. Keeps the kitchen cleaner than he found it 🧽', age: 26, clean: 4, sleep: 1380, wake: 390, smoking: false, drinking: true, pets: false, cooking: true, guests: 2, noise: 2, diet: 'ANY' },
    { name: 'Rohan Kapoor', job: 'Product manager', bio: 'Weekend cricket, weekday spreadsheets. Big fan of quiet evenings 🏏', age: 28, clean: 4, sleep: 1410, wake: 420, smoking: false, drinking: true, pets: false, cooking: false, guests: 3, noise: 2, diet: 'ANY' },
    { name: 'Vikram Rao', job: 'Chartered accountant', bio: 'Early riser, chai enthusiast, terrible singer but only in the shower ☕', age: 27, clean: 5, sleep: 1350, wake: 360, smoking: false, drinking: false, pets: false, cooking: true, guests: 2, noise: 1, diet: 'VEG' },
    { name: 'Kabir Malhotra', job: 'Product designer', bio: 'Plants, playlists and a very organised fridge 🌿', age: 25, clean: 4, sleep: 1440, wake: 450, smoking: false, drinking: true, pets: true, cooking: true, guests: 3, noise: 3, diet: 'ANY' },
    { name: 'Siddharth Nair', job: 'Data scientist', bio: 'Runs on filter coffee and long walks. Happy to split groceries 🛒', age: 29, clean: 3, sleep: 1380, wake: 420, smoking: false, drinking: true, pets: false, cooking: true, guests: 2, noise: 2, diet: 'ANY' },
    { name: 'Aditya Joshi', job: 'Content creator', bio: 'Works odd hours but wears headphones, promise 🎧', age: 24, clean: 3, sleep: 60, wake: 540, smoking: false, drinking: true, pets: true, cooking: false, guests: 4, noise: 3, diet: 'ANY' },
    { name: 'Neel Desai', job: 'Mechanical engineer', bio: 'Cooks a mean dal tadka on Sundays. Looking for a calm, tidy place 🍲', age: 27, clean: 4, sleep: 1380, wake: 400, smoking: false, drinking: false, pets: false, cooking: true, guests: 2, noise: 2, diet: 'VEG' },
    { name: 'Karan Sethi', job: 'Sales lead', bio: 'Out most evenings, home for movie nights on weekends 🍿', age: 28, clean: 3, sleep: 1410, wake: 420, smoking: false, drinking: true, pets: false, cooking: false, guests: 3, noise: 3, diet: 'ANY' },
  ],
  female: [
    { name: 'Ananya Iyer', job: 'Data analyst', bio: 'Plant mom 🌿 Sunday cook, quiet weeknights, long walks.', age: 25, clean: 4, sleep: 1380, wake: 420, smoking: false, drinking: false, pets: true, cooking: true, guests: 2, noise: 2, diet: 'VEG' },
    { name: 'Priya Sharma', job: 'UX researcher', bio: 'Bookshelf bigger than my wardrobe. Loves a tidy living room 📚', age: 26, clean: 5, sleep: 1380, wake: 390, smoking: false, drinking: true, pets: false, cooking: true, guests: 2, noise: 1, diet: 'ANY' },
    { name: 'Meera Pillai', job: 'Architect', bio: 'Sketches, chai and sunlight. Looking for someone respectful and chill ☀️', age: 27, clean: 4, sleep: 1410, wake: 420, smoking: false, drinking: true, pets: true, cooking: false, guests: 3, noise: 2, diet: 'ANY' },
    { name: 'Sneha Kulkarni', job: 'Software engineer', bio: 'Yoga at 6, standups at 10. Kitchen rota believer 🧘‍♀️', age: 25, clean: 4, sleep: 1350, wake: 360, smoking: false, drinking: false, pets: false, cooking: true, guests: 2, noise: 2, diet: 'VEG' },
    { name: 'Riya Banerjee', job: 'Marketing manager', bio: 'Brunch person, weekend explorer, great at splitting bills fairly 🥞', age: 28, clean: 3, sleep: 1440, wake: 450, smoking: false, drinking: true, pets: false, cooking: false, guests: 3, noise: 3, diet: 'ANY' },
    { name: 'Ishita Verma', job: 'Resident doctor', bio: 'Odd shifts, so I value quiet and a clean bathroom 🩺', age: 27, clean: 5, sleep: 1320, wake: 420, smoking: false, drinking: false, pets: false, cooking: true, guests: 1, noise: 1, diet: 'ANY' },
    { name: 'Kavya Reddy', job: 'Fashion designer', bio: 'Music on, mess off. Happy to share recipes and playlists 🎶', age: 24, clean: 4, sleep: 30, wake: 510, smoking: false, drinking: true, pets: true, cooking: true, guests: 3, noise: 3, diet: 'ANY' },
    { name: 'Tanvi Shah', job: 'Finance associate', bio: 'Gym girl, meal prepper, early to bed on weekdays 💪', age: 26, clean: 4, sleep: 1350, wake: 375, smoking: false, drinking: false, pets: false, cooking: true, guests: 2, noise: 2, diet: 'VEG' },
  ],
};

const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** Make sure this city has DEMO_POOL_SIZE demo flatmates of this gender. Idempotent (keyed by phone). */
export async function ensureDemoPool(city: string, gender: 'male' | 'female'): Promise<void> {
  const prefix = `${BOT_PHONE_PREFIX}${slug(city)}:${gender}:`;
  const existing = await prisma.user.count({ where: { phone: { startsWith: prefix } } });
  if (existing >= DEMO_POOL_SIZE) return;
  for (const [i, p] of PERSONAS[gender].slice(0, DEMO_POOL_SIZE).entries()) {
    const phone = `${prefix}${i}`;
    const dob = new Date(Date.UTC(new Date().getUTCFullYear() - p.age, (i * 3) % 12, 5 + i));
    const user = await prisma.user.upsert({ where: { phone }, update: {}, create: { phone, name: p.name, gender, dob } });
    await prisma.profile.upsert({
      where: { userId: user.id },
      update: {},
      // why: wide budget range so the budget hard-filter never hides demo flatmates.
      create: { userId: user.id, city, bio: p.bio, occupation: p.job, budgetMin: 8000, budgetMax: 90000, moveInDate: new Date(Date.now() + (10 + i * 4) * 86400000), mode: i % 2 ? 'HAS_FLAT' : 'NEEDS_FLAT', photos: [] },
    });
    await prisma.lifestyle.upsert({
      where: { userId: user.id },
      update: {},
      create: { userId: user.id, sleepTime: p.sleep, wakeTime: p.wake, cleanliness: p.clean, smoking: p.smoking, drinking: p.drinking, pets: p.pets, diet: p.diet, guestsLevel: p.guests, noiseLevel: p.noise, cooking: p.cooking },
    });
  }
}

/**
 * Called before a right swipe is stored. If the user has been swiping for a minute and has no demo match yet,
 * the demo flatmate "likes back" so the normal mutual-like path creates the match.
 */
export async function maybeAutoLikeBack(userId: string, targetId: string): Promise<boolean> {
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { phone: true } });
  if (!isBotPhone(target?.phone)) return false;
  const first = await prisma.swipe.findFirst({ where: { fromUser: userId }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
  if (!first || Date.now() - first.createdAt.getTime() < AUTO_MATCH_AFTER_MS) return false;
  const alreadyHasDemoMatch = await prisma.match.findFirst({
    where: { OR: [{ userA: userId, bUser: { phone: { startsWith: BOT_PHONE_PREFIX } } }, { userB: userId, aUser: { phone: { startsWith: BOT_PHONE_PREFIX } } }] },
    select: { id: true },
  });
  if (alreadyHasDemoMatch) return false;
  await prisma.swipe.upsert({
    where: { fromUser_toUser: { fromUser: targetId, toUser: userId } },
    update: { action: 'LIKE' },
    create: { fromUser: targetId, toUser: userId, action: 'LIKE' },
  });
  return true;
}

/** The demo flatmate says hi a few seconds after the match, like a real person checking their phone. */
export function sendOpener(matchId: string, botId: string, toUserId: string): void {
  setTimeout(async () => {
    const bot = await prisma.user.findUnique({ where: { id: botId }, select: { name: true } });
    const first = bot?.name.split(' ')[0] ?? 'there';
    void say(matchId, botId, toUserId, [pick([`heyy 👋 ${first} here! so glad we matched 😄`, `hiii 😊 it's ${first}! your profile seemed really chill`, `hey hey 👋 ${first} this side, still looking for a place?`])]);
  }, 3500);
}

// Intents already answered per match, so a repeated question gets "like I said" framing.
// ponytail: in-memory, lost on restart (harmless, only affects phrasing).
const answeredByMatch = new Map<string, Set<string>>();
const replyQueue = new Map<string, Promise<void>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hook for postMessage: if the other side is a demo flatmate, read it, type, and reply like a person. */
export async function maybeBotReply(matchId: string, otherId: string, toUserId: string, text: string): Promise<void> {
  const bot = await prisma.user.findUnique({ where: { id: otherId }, include: { profile: true, lifestyle: true } });
  if (!bot || !isBotPhone(bot.phone)) return;
  const persona: Persona = {
    first: bot.name.split(' ')[0]!, female: bot.gender === 'female', city: bot.profile?.city ?? 'the city',
    job: bot.profile?.occupation ?? 'Software engineer', hasFlat: bot.profile?.mode === 'HAS_FLAT',
    cooking: bot.lifestyle?.cooking ?? true, pets: bot.lifestyle?.pets ?? false, smoking: bot.lifestyle?.smoking ?? false,
    drinking: bot.lifestyle?.drinking ?? false, early: (bot.lifestyle?.wakeTime ?? 420) <= 420,
    cleanliness: bot.lifestyle?.cleanliness ?? 4, guests: bot.lifestyle?.guestsLevel ?? 2, veg: (bot.lifestyle?.diet ?? '').toUpperCase() === 'VEG',
    budgetMin: 0, budgetMax: 0,
    seed: [...bot.id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 9973, 7),
  };
  // why: demo profiles store a deliberately wide budget (so filters never hide them); talk about a realistic one.
  persona.budgetMin = 12000 + (persona.seed % 6) * 2000;
  persona.budgetMax = persona.budgetMin + 10000;
  const recent = await prisma.message.findMany({ where: { matchId }, orderBy: { createdAt: 'desc' }, take: 24, select: { senderId: true, text: true } });
  const history = recent.reverse().slice(0, -1).map((m) => ({ fromMe: m.senderId === otherId, text: m.text }));

  // why: one reply at a time per chat, in order, like a person answering messages one after another.
  const previous = replyQueue.get(matchId) ?? Promise.resolve();
  const job = previous.then(async () => {
  await sleep(700 + Math.random() * 900);
  emitRead(toUserId, matchId, otherId); // a person reads first, then starts typing a moment later
  let lines = await llmReply(persona, history, text);
  if (!lines) {
    const answered = answeredByMatch.get(matchId) ?? new Set<string>();
    const out = composeChatReply(text, persona, { history: history.filter((h) => h.fromMe).map((h) => h.text), answered });
    out.intents.forEach((i) => answered.add(i));
    answeredByMatch.set(matchId, answered);
    lines = out.lines;
  }
  await sleep(600 + Math.random() * 1000);
  await say(matchId, otherId, toUserId, lines);
  }).catch((err) => logger.error({ err, matchId }, 'demo flatmate reply failed'));
  replyQueue.set(matchId, job);
  void job.finally(() => { if (replyQueue.get(matchId) === job) replyQueue.delete(matchId); });
}

/** Send one or more lines with a typing indicator sized to each line. */
async function say(matchId: string, botId: string, toUserId: string, lines: string[]): Promise<void> {
  try {
    for (const text of lines) {
      const typingMs = Math.min(5000, 1000 + text.length * 55);
      emitTyping(toUserId, matchId, botId);
      const tick = setInterval(() => emitTyping(toUserId, matchId, botId), 1200);
      await new Promise((r) => setTimeout(r, typingMs));
      clearInterval(tick);
      const msg = await prisma.message.create({ data: { matchId, senderId: botId, text } });
      emitMessage(toUserId, msg);
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (err) { logger.error({ err, matchId }, 'demo flatmate message failed'); }
}

const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;
