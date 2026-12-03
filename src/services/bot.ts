// Demo flatmates: profiles that fill up small decks, match back during a demo, and chat like real people.
// Discover, swipes and messages call into this file; replies come from chat-llm.ts or chat-engine.ts.
import { normalizeCity } from '../lib/cities.js';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { emitMessage, emitRead, emitTyping } from '../sockets/index.js';
import { composeChatReply, lifeOf, type Persona } from './chat-engine.js';
import { llmReply } from './chat-llm.js';
import { computeScore } from './matching.js';

/**
 * Demo flatmates.
 *
 * - Every city + gender deck is topped up with DEMO_POOL_SIZE demo profiles (cartoon avatars, no photos),
 *   created lazily the first time someone in that city/gender opens discover.
 * - Every 10th swipe (MATCH_EVERY_N_SWIPES) gives a demo match: the demo flatmate on screen if it was liked,
 *   otherwise a random one from the same city, so a live demo always shows a match landing.
 * - Demo flatmates chat back like a person: read receipt, typing indicator, a pause, casual replies with emojis.
 *
 * Demo users are ordinary User rows whose phone starts with BOT_PHONE_PREFIX, so no schema change is needed.
 */
/** Phone prefix that marks a user row as a demo flatmate. */
export const BOT_PHONE_PREFIX = 'bot:';
/** How many demo flatmates each city and gender deck gets. */
export const DEMO_POOL_SIZE = 8;
/** Every 10th swipe gives a demo match, so a live demo always shows matching and chat working. */
export const MATCH_EVERY_N_SWIPES = 10;

/**
 * True when this account should see demo flatmates and planned demo matches.
 * DEMO_USERS="all" turns demo on for everyone; a comma list of emails turns it on only for them.
 */
export function demoOn(email: string | null | undefined): boolean {
  const list = env.DEMO_USERS.trim().toLowerCase();
  if (list === 'all') return true;
  return (
    !!email &&
    list
      .split(',')
      .map((e) => e.trim())
      .includes(email.toLowerCase())
  );
}

/** True when this phone belongs to a demo flatmate. */
export const isBotPhone = (phone: string | null | undefined) => !!phone?.startsWith(BOT_PHONE_PREFIX);

// The fixed details used to create one demo flatmate. Sleep and wake are minutes after midnight.
type DemoSeed = {
  name: string;
  job: string;
  bio: string;
  age: number;
  clean: number;
  sleep: number;
  wake: number;
  smoking: boolean;
  drinking: boolean;
  pets: boolean;
  cooking: boolean;
  guests: number;
  noise: number;
  diet: string;
};

// The demo flatmate profiles, split by gender so each deck only shows people of the matching gender.
const PERSONAS: Record<'male' | 'female', DemoSeed[]> = {
  male: [
    {
      name: 'Arjun Mehta',
      job: 'Backend developer',
      bio: 'Gym at 7, laptop by 10. Keeps the kitchen cleaner than he found it 🧽',
      age: 26,
      clean: 4,
      sleep: 1380,
      wake: 390,
      smoking: false,
      drinking: true,
      pets: false,
      cooking: true,
      guests: 2,
      noise: 2,
      diet: 'ANY',
    },
    {
      name: 'Rohan Kapoor',
      job: 'Product manager',
      bio: 'Weekend cricket, weekday spreadsheets. Big fan of quiet evenings 🏏',
      age: 28,
      clean: 4,
      sleep: 1410,
      wake: 420,
      smoking: false,
      drinking: true,
      pets: false,
      cooking: false,
      guests: 3,
      noise: 2,
      diet: 'ANY',
    },
    {
      name: 'Vikram Rao',
      job: 'Chartered accountant',
      bio: 'Early riser, chai enthusiast, terrible singer but only in the shower ☕',
      age: 27,
      clean: 5,
      sleep: 1350,
      wake: 360,
      smoking: false,
      drinking: false,
      pets: false,
      cooking: true,
      guests: 2,
      noise: 1,
      diet: 'VEG',
    },
    {
      name: 'Kabir Malhotra',
      job: 'Product designer',
      bio: 'Plants, playlists and a very organised fridge 🌿',
      age: 25,
      clean: 4,
      sleep: 1440,
      wake: 450,
      smoking: false,
      drinking: true,
      pets: true,
      cooking: true,
      guests: 3,
      noise: 3,
      diet: 'ANY',
    },
    {
      name: 'Siddharth Nair',
      job: 'Data scientist',
      bio: 'Runs on filter coffee and long walks. Happy to split groceries 🛒',
      age: 29,
      clean: 3,
      sleep: 1380,
      wake: 420,
      smoking: false,
      drinking: true,
      pets: false,
      cooking: true,
      guests: 2,
      noise: 2,
      diet: 'ANY',
    },
    {
      name: 'Aditya Joshi',
      job: 'Content creator',
      bio: 'Works odd hours but wears headphones, promise 🎧',
      age: 24,
      clean: 3,
      sleep: 60,
      wake: 540,
      smoking: false,
      drinking: true,
      pets: true,
      cooking: false,
      guests: 4,
      noise: 3,
      diet: 'ANY',
    },
    {
      name: 'Neel Desai',
      job: 'Mechanical engineer',
      bio: 'Cooks a mean dal tadka on Sundays. Looking for a calm, tidy place 🍲',
      age: 27,
      clean: 4,
      sleep: 1380,
      wake: 400,
      smoking: false,
      drinking: false,
      pets: false,
      cooking: true,
      guests: 2,
      noise: 2,
      diet: 'VEG',
    },
    {
      name: 'Karan Sethi',
      job: 'Sales lead',
      bio: 'Out most evenings, home for movie nights on weekends 🍿',
      age: 28,
      clean: 3,
      sleep: 1410,
      wake: 420,
      smoking: false,
      drinking: true,
      pets: false,
      cooking: false,
      guests: 3,
      noise: 3,
      diet: 'ANY',
    },
  ],
  female: [
    {
      name: 'Ananya Iyer',
      job: 'Data analyst',
      bio: 'Plant mom 🌿 Sunday cook, quiet weeknights, long walks.',
      age: 25,
      clean: 4,
      sleep: 1380,
      wake: 420,
      smoking: false,
      drinking: false,
      pets: true,
      cooking: true,
      guests: 2,
      noise: 2,
      diet: 'VEG',
    },
    {
      name: 'Priya Sharma',
      job: 'UX researcher',
      bio: 'Bookshelf bigger than my wardrobe. Loves a tidy living room 📚',
      age: 26,
      clean: 5,
      sleep: 1380,
      wake: 390,
      smoking: false,
      drinking: true,
      pets: false,
      cooking: true,
      guests: 2,
      noise: 1,
      diet: 'ANY',
    },
    {
      name: 'Meera Pillai',
      job: 'Architect',
      bio: 'Sketches, chai and sunlight. Looking for someone respectful and chill ☀️',
      age: 27,
      clean: 4,
      sleep: 1410,
      wake: 420,
      smoking: false,
      drinking: true,
      pets: true,
      cooking: false,
      guests: 3,
      noise: 2,
      diet: 'ANY',
    },
    {
      name: 'Sneha Kulkarni',
      job: 'Software engineer',
      bio: 'Yoga at 6, standups at 10. Kitchen rota believer 🧘‍♀️',
      age: 25,
      clean: 4,
      sleep: 1350,
      wake: 360,
      smoking: false,
      drinking: false,
      pets: false,
      cooking: true,
      guests: 2,
      noise: 2,
      diet: 'VEG',
    },
    {
      name: 'Riya Banerjee',
      job: 'Marketing manager',
      bio: 'Brunch person, weekend explorer, great at splitting bills fairly 🥞',
      age: 28,
      clean: 3,
      sleep: 1440,
      wake: 450,
      smoking: false,
      drinking: true,
      pets: false,
      cooking: false,
      guests: 3,
      noise: 3,
      diet: 'ANY',
    },
    {
      name: 'Ishita Verma',
      job: 'Resident doctor',
      bio: 'Odd shifts, so I value quiet and a clean bathroom 🩺',
      age: 27,
      clean: 5,
      sleep: 1320,
      wake: 420,
      smoking: false,
      drinking: false,
      pets: false,
      cooking: true,
      guests: 1,
      noise: 1,
      diet: 'ANY',
    },
    {
      name: 'Kavya Reddy',
      job: 'Fashion designer',
      bio: 'Music on, mess off. Happy to share recipes and playlists 🎶',
      age: 24,
      clean: 4,
      sleep: 30,
      wake: 510,
      smoking: false,
      drinking: true,
      pets: true,
      cooking: true,
      guests: 3,
      noise: 3,
      diet: 'ANY',
    },
    {
      name: 'Tanvi Shah',
      job: 'Finance associate',
      bio: 'Gym girl, meal prepper, early to bed on weekdays 💪',
      age: 26,
      clean: 4,
      sleep: 1350,
      wake: 375,
      smoking: false,
      drinking: false,
      pets: false,
      cooking: true,
      guests: 2,
      noise: 2,
      diet: 'VEG',
    },
  ],
};

// Turns a city name into a safe lowercase key for the phone prefix, e.g. "New Delhi" to "new-delhi".
const slug = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

// Name, job and hobby lists for generated demo flatmates (used after the hand-written PERSONAS run out).
const FIRST_NAMES: Record<'male' | 'female', string[]> = {
  male: [
    'Aman',
    'Rahul',
    'Nikhil',
    'Varun',
    'Ishaan',
    'Kunal',
    'Yash',
    'Harsh',
    'Dev',
    'Akash',
    'Pranav',
    'Rohit',
    'Sahil',
    'Tanmay',
    'Arnav',
    'Manav',
    'Om',
    'Ritesh',
    'Gaurav',
    'Abhay',
    'Parth',
    'Kartik',
    'Saurabh',
    'Vivek',
    'Ayush',
  ],
  female: [
    'Aditi',
    'Pooja',
    'Nisha',
    'Kritika',
    'Shreya',
    'Divya',
    'Simran',
    'Ankita',
    'Payal',
    'Neha',
    'Tanya',
    'Rhea',
    'Sakshi',
    'Megha',
    'Isha',
    'Kavya',
    'Anjali',
    'Nandini',
    'Pallavi',
    'Swati',
    'Aishwarya',
    'Bhavna',
    'Charu',
    'Diya',
    'Esha',
  ],
};
const LAST_NAMES = [
  'Sharma',
  'Verma',
  'Gupta',
  'Iyer',
  'Nair',
  'Reddy',
  'Mehta',
  'Joshi',
  'Kulkarni',
  'Patel',
  'Bose',
  'Chopra',
  'Malhotra',
  'Desai',
  'Pillai',
  'Saxena',
  'Agarwal',
  'Rao',
  'Menon',
  'Bhatt',
];
const JOBS = [
  'Software engineer',
  'UX designer',
  'Data analyst',
  'Product manager',
  'Marketing executive',
  'Chartered accountant',
  'Content writer',
  'Sales manager',
  'Architect',
  'HR executive',
  'Mechanical engineer',
  'Teacher',
  'Consultant',
  'Graphic designer',
  'Research associate',
];
const HOBBIES = [
  'weekend treks',
  'cooking new recipes',
  'cricket on Sundays',
  'reading thrillers',
  'gym before work',
  'trying new cafes',
  'playing guitar',
  'board game nights',
  'long evening walks',
  'photography',
  'yoga',
  'binge watching series',
];
const VIBES = [
  'Tidy, calm and easy to live with.',
  'Early riser who keeps the kitchen clean.',
  'Quiet on weekdays, social on weekends.',
  'Looking for a respectful, low drama flatmate.',
  'Big on splitting chores fairly.',
  'Works hybrid, needs a quiet corner on WFH days.',
];

/**
 * The demo flatmate at position i for a gender. The first ones are the hand-written PERSONAS; after that we
 * build realistic ones from the lists above, so a deck never runs out however many swipes someone has.
 * The same index always gives the same person.
 */
function personaAt(gender: 'male' | 'female', i: number): DemoSeed {
  const handWritten = PERSONAS[gender][i];
  if (handWritten) return handWritten;
  const first = FIRST_NAMES[gender][i % FIRST_NAMES[gender].length]!;
  const last = LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length]!;
  const hobby = HOBBIES[(i * 5 + 1) % HOBBIES.length]!;
  const early = i % 3 !== 0;
  return {
    name: `${first} ${last}`,
    job: JOBS[(i * 3 + 2) % JOBS.length]!,
    bio: `${VIBES[i % VIBES.length]} Loves ${hobby}.`,
    age: 22 + (i % 9),
    clean: 3 + (i % 3),
    sleep: early ? 1350 + (i % 4) * 15 : 30 + (i % 3) * 30,
    wake: early ? 360 + (i % 4) * 15 : 480 + (i % 3) * 30,
    smoking: i % 11 === 0,
    drinking: i % 3 === 0,
    pets: i % 4 === 0,
    cooking: i % 2 === 0,
    guests: 1 + (i % 4),
    noise: 1 + (i % 3),
    diet: i % 3 === 1 ? 'VEG' : 'ANY',
  };
}

/** Phone prefix shared by every demo flatmate of one city and gender. */
export const demoPrefix = (city: string, gender: 'male' | 'female') =>
  `${BOT_PHONE_PREFIX}${slug(city)}:${gender}:`;

/** Most demo flatmates we create for one city and gender. */
const MAX_DEMO_POOL = 150;

/**
 * Make sure this city and gender has at least `target` demo flatmates (default DEMO_POOL_SIZE).
 * New ones are written in three batch queries (users, profiles, lifestyles), not three queries per person,
 * so topping up a deck by dozens of people stays fast. Safe to run more than once (keyed by phone).
 */
export async function ensureDemoPool(
  city: string,
  gender: 'male' | 'female',
  target = DEMO_POOL_SIZE,
): Promise<void> {
  // Step 1: count the demo flatmates this city and gender already has, and stop if there are enough.
  const prefix = demoPrefix(city, gender);
  const want = Math.min(target, MAX_DEMO_POOL);
  const existing = await prisma.user.count({ where: { phone: { startsWith: prefix } } });
  if (existing >= want) return;

  // Step 2: create the missing people in one batch.
  const indexes = Array.from({ length: want - existing }, (_, k) => existing + k);
  const seeds = indexes.map((i) => ({ i, phone: `${prefix}${i}`, p: personaAt(gender, i) }));
  await prisma.user.createMany({
    data: seeds.map(({ i, phone, p }) => ({
      phone,
      name: p.name,
      gender,
      dob: new Date(Date.UTC(new Date().getUTCFullYear() - p.age, (i * 3) % 12, 1 + (i % 27))),
    })),
    skipDuplicates: true,
  });

  // Step 3: their profiles and lifestyles, again one batch each.
  const users = await prisma.user.findMany({
    where: { phone: { in: seeds.map((x) => x.phone) } },
    select: { id: true, phone: true },
  });
  const idByPhone = new Map(users.map((u) => [u.phone, u.id]));
  const rows = seeds
    .filter((x) => idByPhone.has(x.phone))
    .map((x) => ({ ...x, userId: idByPhone.get(x.phone)! }));
  await prisma.profile.createMany({
    data: rows.map(({ i, userId, p }) => ({
      userId,
      city,
      bio: p.bio,
      occupation: p.job,
      // A wide budget range so the budget filter never hides demo flatmates.
      budgetMin: 8000,
      budgetMax: 90000,
      moveInDate: new Date(Date.now() + (10 + (i % 20) * 3) * 86400000),
      mode: i % 2 ? ('HAS_FLAT' as const) : ('NEEDS_FLAT' as const),
      photos: [],
    })),
    skipDuplicates: true,
  });
  await prisma.lifestyle.createMany({
    data: rows.map(({ userId, p }) => ({
      userId,
      sleepTime: p.sleep,
      wakeTime: p.wake,
      cleanliness: p.clean,
      smoking: p.smoking,
      drinking: p.drinking,
      pets: p.pets,
      diet: p.diet,
      guestsLevel: p.guests,
      noiseLevel: p.noise,
      cooking: p.cooking,
    })),
    skipDuplicates: true,
  });
}

/**
 * The swipe that brings someone's first demo match: the 3rd or the 4th, picked from their user id, so it feels
 * random but stays the same for that person (a page refresh cannot make it skip or repeat).
 */
export function firstDemoMatchAt(userId: string): number {
  const sum = [...userId].reduce((n, ch) => n + ch.charCodeAt(0), 0);
  return 3 + (sum % 2);
}

/** True when this swipe brings a demo match: the first one at swipe 3 or 4, then every 10th (10, 20, 30...). */
export function isMilestoneSwipe(totalSwipes: number, userId = ''): boolean {
  return (
    totalSwipes === firstDemoMatchAt(userId) || (totalSwipes > 0 && totalSwipes % MATCH_EVERY_N_SWIPES === 0)
  );
}

/**
 * True on the swipes where a demo flatmate sends a match request: the 2nd swipe, then the 7th, 17th and so on.
 * These never land on a demo match swipe (3rd or 4th, then every 10th).
 */
export function isDemoRequestSwipe(totalSwipes: number): boolean {
  return totalSwipes === 2 || (totalSwipes > 2 && totalSwipes % MATCH_EVERY_N_SWIPES === 7);
}

/**
 * A demo flatmate from the user's city and gender likes them, so it shows up as a match request.
 * Picks someone the user has not swiped yet and who has not already liked them. Returns the flatmate's id, or null.
 */
export async function sendDemoRequest(userId: string): Promise<string | null> {
  const me = await prisma.user.findUnique({ where: { id: userId }, include: { profile: true } });
  if (!me?.profile?.city) return null;
  const [mine, theirs, blocks] = await Promise.all([
    prisma.swipe.findMany({ where: { fromUser: userId }, select: { toUser: true } }),
    prisma.swipe.findMany({ where: { toUser: userId }, select: { fromUser: true } }),
    prisma.block.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    }),
  ]);
  const skip = [
    ...mine.map((s) => s.toUser),
    ...theirs.map((s) => s.fromUser),
    ...blocks.flatMap((b) => [b.blockerId, b.blockedId]),
  ];
  const pool = await prisma.user.findMany({
    where: {
      phone: { startsWith: BOT_PHONE_PREFIX },
      gender: me.gender === 'female' ? 'female' : 'male',
      profile: { city: { equals: normalizeCity(me.profile.city), mode: 'insensitive' } },
      id: { notIn: skip },
    },
    select: { id: true },
  });
  if (!pool.length) return null;
  const bot = pool[Math.floor(Math.random() * pool.length)]!;
  await prisma.swipe.create({ data: { fromUser: bot.id, toUser: userId, action: 'LIKE' } });
  return bot.id;
}

/**
 * On a milestone swipe that is a like on a demo flatmate, that flatmate likes back.
 * The caller's normal mutual-like check then creates the match with the person on screen.
 */
export async function milestoneLikeBack(userId: string, targetId: string): Promise<boolean> {
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { phone: true } });
  if (!isBotPhone(target?.phone)) return false;
  await prisma.swipe.upsert({
    where: { fromUser_toUser: { fromUser: targetId, toUser: userId } },
    update: { action: 'LIKE' },
    create: { fromUser: targetId, toUser: userId, action: 'LIKE' },
  });
  return true;
}

/**
 * On a milestone swipe that did not already match (a pass, or a like on a real person),
 * a random demo flatmate from the user's city and gender matches them instead.
 * Skips flatmates the user passed on, blocked or already matched. Returns the new match, or null.
 */
export async function createMilestoneMatch(
  userId: string,
): Promise<{ matchId: string; botId: string } | null> {
  const me = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true, lifestyle: true },
  });
  if (!me?.profile?.city) return null;
  const city = normalizeCity(me.profile.city);
  const gender = me.gender === 'female' ? 'female' : 'male';
  await ensureDemoPool(city, gender);

  // Step 1: people to skip.
  const [passed, matches, blocks] = await Promise.all([
    prisma.swipe.findMany({ where: { fromUser: userId, action: 'PASS' }, select: { toUser: true } }),
    prisma.match.findMany({
      where: { OR: [{ userA: userId }, { userB: userId }] },
      select: { userA: true, userB: true },
    }),
    prisma.block.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      select: { blockerId: true, blockedId: true },
    }),
  ]);
  const skip = new Set<string>([
    ...passed.map((s) => s.toUser),
    ...matches.flatMap((m) => [m.userA, m.userB]),
    ...blocks.flatMap((b) => [b.blockerId, b.blockedId]),
  ]);

  // Step 2: pick a random demo flatmate from this city's pool.
  const pool = await prisma.user.findMany({
    where: {
      phone: { startsWith: BOT_PHONE_PREFIX },
      gender,
      profile: { city: { equals: city, mode: 'insensitive' } },
      id: { notIn: [...skip] },
    },
    include: { profile: true, lifestyle: true },
  });
  if (!pool.length) return null;
  const bot = pool[Math.floor(Math.random() * pool.length)]!;

  // Step 3: save the likes and the match.
  const [userA, userB] = userId < bot.id ? [userId, bot.id] : [bot.id, userId];
  const score =
    me.lifestyle && bot.lifestyle && bot.profile
      ? computeScore(
          {
            ...me.lifestyle,
            city: me.profile.city,
            budgetMin: me.profile.budgetMin,
            budgetMax: me.profile.budgetMax,
          } as any,
          {
            ...bot.lifestyle,
            city: bot.profile.city,
            budgetMin: bot.profile.budgetMin,
            budgetMax: bot.profile.budgetMax,
          } as any,
        ).score
      : 80;
  // Likes both ways plus the match. Each write is "insert or keep" on a unique key, so no transaction is needed.
  // The user's side is a gift, not a swipe they made, so it is dated in the past and never counts toward the
  // 24 hour swipe limit.
  for (const [from, to] of [
    [userId, bot.id],
    [bot.id, userId],
  ] as const) {
    await prisma.swipe.upsert({
      where: { fromUser_toUser: { fromUser: from, toUser: to } },
      update: { action: 'LIKE' },
      create: {
        fromUser: from,
        toUser: to,
        action: 'LIKE',
        ...(from === userId ? { createdAt: new Date(0) } : {}),
      },
    });
  }
  const match = await prisma.match.upsert({
    where: { userA_userB: { userA, userB } },
    update: {},
    create: { userA, userB, score },
  });
  return { matchId: match.id, botId: bot.id };
}

/**
 * Builds the chat persona of a demo flatmate from their profile and lifestyle, with safe defaults.
 * The seed is a small number from the user id, so the same flatmate always gives the same details.
 */
function personaFor(bot: {
  id: string;
  name: string;
  gender: string | null;
  profile: { city: string | null; occupation: string | null; mode: string | null } | null;
  lifestyle: {
    cooking: boolean;
    pets: boolean;
    smoking: boolean;
    drinking: boolean;
    wakeTime: number;
    cleanliness: number;
    guestsLevel: number;
    diet: string | null;
  } | null;
}): Persona {
  const seed = [...bot.id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 9973, 7);
  // Demo profiles store a very wide budget on purpose (so filters never hide them), so we talk about a realistic one.
  const budgetMin = 12000 + (seed % 6) * 2000;
  return {
    first: bot.name.split(' ')[0]!,
    female: bot.gender === 'female',
    city: bot.profile?.city ?? 'the city',
    job: bot.profile?.occupation ?? 'Software engineer',
    hasFlat: bot.profile?.mode === 'HAS_FLAT',
    cooking: bot.lifestyle?.cooking ?? true,
    pets: bot.lifestyle?.pets ?? false,
    smoking: bot.lifestyle?.smoking ?? false,
    drinking: bot.lifestyle?.drinking ?? false,
    early: (bot.lifestyle?.wakeTime ?? 420) <= 420,
    cleanliness: bot.lifestyle?.cleanliness ?? 4,
    guests: bot.lifestyle?.guestsLevel ?? 2,
    veg: (bot.lifestyle?.diet ?? '').toUpperCase() === 'VEG',
    budgetMin,
    budgetMax: budgetMin + 10000,
    seed,
  };
}

/** The demo flatmate says hi a few seconds after the match, like a real person checking their phone. */
export function sendOpener(matchId: string, botId: string, toUserId: string): void {
  setTimeout(async () => {
    const bot = await prisma.user.findUnique({
      where: { id: botId },
      include: { profile: true, lifestyle: true },
    });
    if (!bot) return;
    const p = personaFor(bot);
    const life = lifeOf(p);
    const hi = pick([`hey! I'm ${p.first} 👋`, `hi, ${p.first} here 😊`, `hey there, I'm ${p.first}!`]);
    // One genuine question, like a person would open with: about the flat, the area, or what they do.
    const ask = p.hasFlat
      ? pick([
          `I have a ${life.bhk}bhk in ${life.area}, ${p.city}, and the second room is free from next month. are you still looking?`,
          `my flat is in ${life.area}. what area of ${p.city} works best for you?`,
        ])
      : pick([
          `I'm also looking for a place in ${p.city}, somewhere around ${life.area}. which area are you looking at?`,
          `I'm a ${p.job.toLowerCase()} looking for a flat in ${p.city}. what kind of place are you hoping to find?`,
          `nice to match! are you new to ${p.city} or have you been here a while?`,
        ]);
    void say(matchId, botId, toUserId, [hi, ask]);
  }, 3000);
}

// Intents already answered per match, so a repeated question gets "like I said" framing.
// Note: this lives in memory and is lost on restart. That is harmless, it only changes the wording.
const answeredByMatch = new Map<string, Set<string>>();
// The last pending reply for each match, so replies in one chat run one after another.
const replyQueue = new Map<string, Promise<void>>();
// Waits for the given number of milliseconds.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Hook for postMessage: if the other side is a demo flatmate, read it, type, and reply like a person. */
export async function maybeBotReply(
  matchId: string,
  otherId: string,
  toUserId: string,
  text: string,
): Promise<void> {
  const bot = await prisma.user.findUnique({
    where: { id: otherId },
    include: { profile: true, lifestyle: true },
  });
  if (!bot || !isBotPhone(bot.phone)) return;
  // Step 1: build the persona from the demo user's profile and lifestyle.
  const persona = personaFor(bot);
  // Step 2: load recent messages in time order. We drop the newest one because it is the text we are replying to.
  const recent = await prisma.message.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: 24,
    select: { senderId: true, text: true },
  });
  const history = recent
    .reverse()
    .slice(0, -1)
    .map((m) => ({ fromMe: m.senderId === otherId, text: m.text }));

  // Step 3: queue the reply. We send one reply at a time per chat, in order, like a person answering
  // messages one after another.
  const previous = replyQueue.get(matchId) ?? Promise.resolve();
  const job = previous
    .then(async () => {
      await sleep(700 + Math.random() * 900);
      emitRead(toUserId, matchId, otherId); // a person reads first, then starts typing a moment later
      // Try a Claude reply first, then fall back to the rule engine.
      let lines = await llmReply(persona, history, text);
      if (!lines) {
        const answered = answeredByMatch.get(matchId) ?? new Set<string>();
        const out = composeChatReply(text, persona, {
          history: history.filter((h) => h.fromMe).map((h) => h.text),
          answered,
        });
        out.intents.forEach((i) => answered.add(i));
        answeredByMatch.set(matchId, answered);
        lines = out.lines;
      }
      await sleep(600 + Math.random() * 1000);
      await say(matchId, otherId, toUserId, lines);
    })
    .catch((err) => logger.error({ err, matchId }, 'demo flatmate reply failed'));
  // Remember this reply as the latest one, and clear it when done unless a newer reply took its place.
  replyQueue.set(matchId, job);
  void job.finally(() => {
    if (replyQueue.get(matchId) === job) replyQueue.delete(matchId);
  });
}

/** Send one or more lines with a typing indicator sized to each line. */
async function say(matchId: string, botId: string, toUserId: string, lines: string[]): Promise<void> {
  try {
    for (const text of lines) {
      // Longer lines take longer to "type", capped at 5 seconds. We repeat the typing event so it stays visible.
      const typingMs = Math.min(5000, 1000 + text.length * 55);
      emitTyping(toUserId, matchId, botId);
      const tick = setInterval(() => emitTyping(toUserId, matchId, botId), 1200);
      await new Promise((r) => setTimeout(r, typingMs));
      clearInterval(tick);
      const msg = await prisma.message.create({ data: { matchId, senderId: botId, text } });
      emitMessage(toUserId, msg);
      void import('./push.js').then((m) => m.pushMessage(toUserId, botId, text));
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (err) {
    logger.error({ err, matchId }, 'demo flatmate message failed');
  }
}

// Returns a random item from the list.
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;
