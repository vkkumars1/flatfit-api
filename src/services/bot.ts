import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import { emitMessage, emitRead, emitTyping } from '../sockets/index.js';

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

type Persona = { name: string; job: string; bio: string; age: number; clean: number; sleep: number; wake: number; smoking: boolean; drinking: boolean; pets: boolean; cooking: boolean; guests: number; noise: number; diet: string };

const PERSONAS: Record<'male' | 'female', Persona[]> = {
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

/** Hook for postMessage: if the other side is a demo flatmate, read it, type, and reply. */
export async function maybeBotReply(matchId: string, otherId: string, toUserId: string, text: string): Promise<void> {
  const bot = await prisma.user.findUnique({ where: { id: otherId }, include: { profile: true, lifestyle: true } });
  if (!bot || !isBotPhone(bot.phone)) return;
  const recent = await prisma.message.findMany({ where: { matchId, senderId: otherId }, orderBy: { createdAt: 'desc' }, take: 8, select: { text: true } });
  const lines = composeReply(text, {
    first: bot.name.split(' ')[0]!, job: bot.profile?.occupation ?? 'working', city: bot.profile?.city ?? 'the city',
    cooking: bot.lifestyle?.cooking ?? true, pets: bot.lifestyle?.pets ?? false, early: (bot.lifestyle?.wakeTime ?? 420) <= 420,
    female: bot.gender === 'female',
  }, new Set(recent.map((m) => m.text)));
  // why: a person reads first, then starts typing a moment later.
  setTimeout(() => emitRead(toUserId, matchId, otherId), 700 + Math.random() * 900);
  setTimeout(() => void say(matchId, otherId, toUserId, lines), 1400 + Math.random() * 1600);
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

// ---------------------------------------------------------------------------------------------
// Reply composer: a small keyword router with persona facts, follow-up questions, and no repeats.
// Casual texting style, never any em dashes.
// ---------------------------------------------------------------------------------------------

type Facts = { first: string; job: string; city: string; cooking: boolean; pets: boolean; early: boolean; female?: boolean };

const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)]!;
function pickFresh(xs: string[], used: Set<string>): string {
  const fresh = xs.filter((x) => !used.has(x));
  return pick(fresh.length ? fresh : xs);
}

const FOLLOW_UPS = [
  'what about you? 😄', 'how about you?', 'wbu?', 'and you? 🙂', 'what are you looking for in a flatmate btw?',
  'when are you planning to move?', 'which area are you eyeing?', 'are you more of a home person or always out? 😅',
];

function topics(f: Facts): [RegExp, string[]][] {
  return [
    [/\b(rent|budget|price|cost|afford|deposit|money)\b|₹|\d+\s?k\b/i, ['budget wise I’m around 15 to 25k for my share tbh 💸', 'I’m flexible on rent, splitting everything 50/50 works for me 🤝', 'rent here is wild 😅 but sharing makes it doable for sure']],
    [/\b(clean|tidy|mess|dishes|chores?|bathroom)\b/i, ['I’m pretty tidy ngl 🧹 dishes don’t stay in the sink overnight', 'cleanliness is a big one for me ✨ maybe we do a simple weekly rota?', 'not obsessive but I like a clean kitchen and bathroom for sure 😌']],
    [/\b(cook|cooking|food|eat|veg|non[- ]?veg|dinner|lunch|breakfast|maggi)\b/i, f.cooking ? ['I love cooking on weekends 🍳 you’re welcome to join', 'I cook most nights, simple dal chawal type stuff 😋', 'cooking is my stress buster honestly 🍲'] : ['I mostly order in 🙈 but I keep the kitchen clean, promise', 'not much of a cook lol, maggi is my signature dish 😂']],
    [/\b(sleep|night|morning|wake|late|early|routine|schedule)\b/i, f.early ? ['I’m an early riser, usually up by 6:30 or 7 🌅', 'I sleep around 11 on weekdays, weekends are a bit late 😴'] : ['bit of a night owl ngl 🦉 but I’m quiet about it', 'I’m usually up late but headphones always on 🎧']],
    [/\b(pet|pets|dog|cat|puppy)\b/i, f.pets ? ['omg I love pets 🐶 do you have one?', 'pets are totally fine with me, more than fine actually 🐾'] : ['I don’t have pets but I’m okay with a chill one 🙂', 'pets are fine as long as they’re house trained haha 🐾']],
    [/\b(smoke|smoking|drink|drinking|party|parties|guests?|friends over|alcohol)\b/i, ['I don’t smoke 🚭 occasional drinks with friends is cool though', 'small get togethers are fine, just not every night 😅', 'friends coming over is totally okay, just a heads up is nice']],
    [/\b(where|location|area|locality|metro|commute|city)\b/i, [`I’m looking around ${f.city}, somewhere close to the metro ideally 🚇`, `anywhere in ${f.city} with an easy commute works for me 📍`]],
    [/\b(job|work|working|do you do|profession|company)\b/i, [`I’m a ${f.job.toLowerCase()} 💼 mostly hybrid these days`, `${f.job.toLowerCase()} by day, netflix by night 😂`]],
    [/\b(your name|who are you|introduce)\b/i, [`I’m ${f.first} 😊`, `${f.first} here 👋`]],
    [/\b(move|moving|shift|available|move-in)\b/i, ['I’m hoping to move in within a month or so 🗓️', 'ideally early next month, but I’m flexible']],
    [/\b(meet|call|visit|see the flat|coffee|video)\b/i, ['sure! maybe coffee this weekend? ☕', 'yes let’s do it 🙌 a quick video call first?', 'would love that, saturday works for me 😊']],
    [/\b(how are you|how r u|how's it going|how’s it going|hows it going|how is your day|wassup|what's up|what’s up|whats up|sup)\b/i, ['all good! just wrapped up work 😮‍💨 how’s your day going?', 'doing well 😄 bit tired but good. you?', 'pretty good! just made chai ☕ you?']],
    [/\b(thanks|thank you|thx|ty)\b/i, ['anytime 😊', 'no worries at all 🙌']],
    [/\b(bye|gtg|good ?night|gn|ttyl|see you)\b/i, ['byee 👋 talk soon!', 'good night 🌙 ttyl!', 'cool, catch you later 😊']],
    [/\b(lol|haha+|hehe|lmao)\b|😂|🤣/i, ['hahaha 😂', 'lol right 😂', 'haha same']],
    [/^(hi+|hey+|hello+|yo|namaste)\b/i, ['heyy 😄', 'hello hello 👋', 'hiii 😊']],
  ];
}

// --- Hinglish: mirror the user's language. Roman-script Hindi markers; 2+ hits (or 1 in a short msg) = Hinglish. ---
const HINGLISH_MARKERS = /\b(hai|hain|ho|hoon|hu|kya|kyu|kyun|nahi|nhi|haan|ha|acha|accha|achha|theek|thik|yaar|yar|bhai|kaise|kaisa|kaisi|kab|kahan|kidhar|mein|me|mujhe|tum|tumhe|aap|apna|tera|mera|kar|karo|karte|karti|raha|rahi|rha|rhi|wala|wali|kitna|kitne|bahut|bohot|bilkul|matlab|chalo|chal|abhi|kal|khana|khaana|banate|banati|kiraya|safai|saaf|subah|raat|sona|milte|milo|shukriya|dhanyavad|haal|koi|sab|bas|thoda|zyada|jaldi|pakka|sahi)\b/gi;
export function isHinglish(text: string): boolean {
  const hits = text.match(HINGLISH_MARKERS)?.length ?? 0;
  const words = text.trim().split(/\s+/).length;
  return hits >= 2 || (hits === 1 && words <= 4);
}

function hinglishTopics(f: Facts): [RegExp, string[]][] {
  return [
    [/\b(rent|budget|kiraya|price|paise|paisa|deposit|kitna)\b|₹|\d+\s?k\b/i, ['budget mera 15 se 25k ke beech hai apne share ka 💸', 'rent 50/50 split kar lenge, koi tension nahi 🤝', 'yaar rent bahut zyada hai aajkal 😅 share karke ho jayega']],
    [/\b(clean|safai|saaf|tidy|bartan|dishes|ganda)\b/i, ['main kaafi saaf rehta/rehti hoon ngl 🧹 bartan raat ko sink mein nahi chhodta/chhodti', 'safai mere liye important hai ✨ weekly rota bana lete hain?', 'obsessive nahi hoon but kitchen aur bathroom saaf chahiye pakka 😌']],
    [/\b(khana|khaana|cook|cooking|banate|banati|banana|food|dinner|lunch|nashta|maggi|veg)\b/i, f.cooking ? ['mujhe weekend pe cooking karna bahut pasand hai 🍳 tum bhi join karna', 'main roz kuch simple bana leta/leti hoon, dal chawal type 😋', 'cooking mera stress buster hai honestly 🍲'] : ['main zyada tar order karta/karti hoon 🙈 but kitchen saaf rakhta/rakhti hoon promise', 'cooking mein main zero hoon lol, maggi meri speciality hai 😂']],
    [/\b(sona|sote|soti|subah|raat|uthte|uthti|late|jaldi|routine)\b/i, f.early ? ['main subah jaldi uthta/uthti hoon, 6:30 7 baje tak 🌅', 'weekdays pe 11 baje tak so jaata/jaati hoon, weekend pe thoda late 😴'] : ['thoda night owl hoon ngl 🦉 but shor nahi karta/karti', 'raat ko late tak jaagta/jaagti hoon but headphones lagake 🎧']],
    [/\b(pet|pets|kutta|dog|billi|cat)\b/i, f.pets ? ['omg mujhe pets bahut pasand hain 🐶 tumhare paas hai koi?', 'pets bilkul chalega, balki aur achha hai 🐾'] : ['mere paas pet nahi hai but chill wala ho toh chalega 🙂', 'pets theek hain bas house trained hon haha 🐾']],
    [/\b(daaru|sharab|drink|smoke|cigarette|party|guests?|dost|friends)\b/i, ['main smoke nahi karta/karti 🚭 kabhi kabhi dosto ke saath drinks chalta hai', 'chhoti si get together theek hai, roz roz nahi 😅', 'dost aa sakte hain bilkul, bas pehle bata dena']],
    [/\b(kahan|kidhar|area|location|metro|office)\b/i, [`main ${f.city} mein hi dekh raha/rahi hoon, metro ke paas ho toh best 🚇`, `${f.city} mein kahin bhi jahan commute easy ho 📍`]],
    [/\b(kaam|job|naukri|kya karte|kya karti|work)\b/i, [`main ${f.job.toLowerCase()} hoon 💼 abhi hybrid chal raha hai`, `din mein ${f.job.toLowerCase()}, raat ko netflix 😂`]],
    [/\b(naam|name)\b/i, [`main ${f.first} 😊`, `${f.first} hoon 👋`]],
    [/\b(shift|kab|move)\b/i, ['ek mahine ke andar shift hona hai 🗓️', 'next month ke start mein ideally, but flexible hoon']],
    [/\b(milte|milo|milna|mil|call|coffee|chai|visit)\b/i, ['haan pakka! weekend pe chai pe milte hain? ☕', 'bilkul 🙌 pehle ek video call kar lein?', 'achha idea hai, saturday chalega 😊']],
    [/\b(kaise ho|kaisi ho|kya haal|kya chal|sab badhiya|kya scene)\b/i, ['sab badhiya! abhi kaam khatam hua 😮‍💨 tumhara din kaisa tha?', 'mast hoon 😄 thoda thak gaya/gayi but theek. tum batao?', 'achha hoon! abhi chai banayi ☕ tum?']],
    [/\b(thanks|thank you|shukriya|dhanyavad)\b/i, ['arre koi baat nahi 😊', 'anytime yaar 🙌']],
    [/\b(bye|chalo|good ?night|gn|baad mein|milte hain)\b/i, ['chalo bye 👋 baad mein baat karte hain!', 'good night 🌙 kal baat karte hain', 'theek hai, catch you later 😊']],
    [/\b(haha+|hehe|lol)\b|😂|🤣/i, ['hahaha 😂', 'lol sahi hai 😂', 'haha same yaar']],
    [/^(hi+|hey+|hello+|namaste|yo)\b/i, ['heyy 😄 kaise ho?', 'hello hello 👋', 'hiii 😊']],
  ];
}

const HINGLISH_FOLLOW_UPS = ['aur tum? 😄', 'tum batao?', 'tumhara kya scene hai?', 'flatmate mein kya dhundh rahe ho btw?', 'kab tak shift karna hai tumhe?', 'kaunsa area dekh rahe ho?'];

/** Returns 1 or 2 short lines; sometimes adds a follow-up question to keep the chat going. */
export function composeReply(text: string, f: Facts, used: Set<string> = new Set()): string[] {
  const t = text.trim();
  if (/^\p{Extended_Pictographic}+$/u.test(t)) return [pick(['😂😂', '🙌', '😄', '❤️', '😅'])];
  const hinglish = isHinglish(t);
  const table = hinglish ? hinglishTopics(f) : topics(f);
  const answers = table.filter(([re]) => re.test(t)).slice(0, 2).map(([, replies]) => pickFresh(replies, used));
  if (!answers.length) {
    const generic = hinglish
      ? (t.endsWith('?') ? ['hmm achha sawaal hai 🤔 mostly haan!', 'depend karta hai, tum kya sochte ho? 😄', 'haha main bhi yahi poochne wala/wali tha/thi 😂'] : ['haha sahi hai 😂', 'achha laga sunke 😊 aur batao!', 'ooh interesting 👀', 'same yaar 🙌', 'bahut badhiya ✨', 'samajh gaya/gayi 👍'])
      : (t.endsWith('?') ? ['hmm good question 🤔 I’d say mostly yes!', 'honestly depends, what do you think? 😄', 'haha I was about to ask you the same 😂'] : ['haha true 😂', 'that’s nice 😊 tell me more!', 'ooh interesting 👀', 'same here honestly 🙌', 'love that ✨', 'makes sense 👍']);
    answers.push(pickFresh(generic, used));
  }
  const closing = /\b(bye|gtg|good ?night|gn|ttyl|thanks|thank you|shukriya|chalo)\b/i.test(t);
  if (!closing && Math.random() < 0.45 && !answers.some((a) => a.includes('?'))) answers.push(pickFresh(hinglish ? HINGLISH_FOLLOW_UPS : FOLLOW_UPS, used));
  // why: Hindi verbs are gendered; lines are written "karta/karti" (male/female) and resolved to the speaker's gender.
  return answers.map((a) => a.replace(/\b([a-z]+)\/([a-z]+)\b/gi, (_, m: string, w: string) => (f.female ? w : m)).replace(/[—–]/g, ','));
}
