/**
 * Rule-based reply engine for demo flatmates. It needs no external API, and bot.ts uses it whenever
 * Claude replies (chat-llm.ts) are off or fail.
 *
 * How it works:
 *  1. Every demo flatmate has a stable "life" (company, office, budget, flat, routine...) derived from their
 *     profile + a seed, so answers stay consistent across the whole chat ("my office is in Cyber City" every time).
 *  2. The incoming message is matched against ~45 intents (English + Hinglish keywords). Up to two are answered.
 *  3. Replies come in the user's language (Hinglish in -> Hinglish out), with Hindi verbs matching the speaker's
 *     gender, a related question back so the chat keeps flowing, no repeats, and small human texting habits
 *     (lowercase starts, split bubbles, the odd typo fixed with a "*" follow-up).
 * We never use em dashes in replies, on purpose, because people rarely type them on a phone.
 */

/** The demo flatmate we are speaking as, built from their profile and lifestyle rows. */
export type Persona = {
  first: string;
  female: boolean;
  city: string;
  job: string;
  hasFlat: boolean;
  cooking: boolean;
  pets: boolean;
  smoking: boolean;
  drinking: boolean;
  early: boolean;
  cleanliness: number;
  guests: number;
  veg: boolean;
  budgetMin: number;
  budgetMax: number;
  seed: number;
};

// Reply language: plain English, or Hinglish (Roman script Hindi mixed with English).
type Lang = 'en' | 'hi';
// Everything a reply template needs: the persona, their life facts, the language and the hour of day.
type Ctx = { p: Persona; life: Life; lang: Lang; hour: number };
// A reply is either fixed text or a small function that fills in persona facts.
type Line = string | ((c: Ctx) => string);
// One topic we can answer. `en` and `hi` are the trigger patterns, `reply` holds possible answers
// per language, and `ask` holds optional follow-up questions on the same topic.
type Intent = {
  id: string;
  en: RegExp;
  hi?: RegExp;
  reply: Record<Lang, Line[]>;
  ask?: Record<Lang, string[]>;
};

// ---------- persona "life": stable facts per demo flatmate ----------

// Picks an item from the list using the seed, so the same flatmate always gets the same choice.
// The salt lets different facts (office, area, hometown) land on different positions.
const pickSeeded = <T>(xs: readonly T[], seed: number, salt: number): T =>
  xs[(seed * 31 + salt * 17) % xs.length]!;

// Office locations per city. Cities not listed get a generic answer.
const OFFICES: Record<string, string[]> = {
  gurugram: ['Cyber City', 'Golf Course Road', 'Udyog Vihar', 'Sohna Road'],
  bangalore: ['Koramangala', 'HSR Layout', 'Whitefield', 'Bellandur'],
  pune: ['Hinjewadi', 'Baner', 'Kharadi', 'Viman Nagar'],
  delhi: ['Connaught Place', 'Saket', 'Nehru Place', 'Okhla'],
  mumbai: ['BKC', 'Andheri East', 'Lower Parel', 'Powai'],
};
// Residential areas per city, used for where the flat is or where they want to live.
const AREAS: Record<string, string[]> = {
  gurugram: ['Sector 45', 'DLF Phase 3', 'Sushant Lok', 'Sector 56'],
  bangalore: ['Indiranagar', 'HSR Sector 2', 'BTM Layout', 'Marathahalli'],
  pune: ['Aundh', 'Wakad', 'Kalyani Nagar', 'Baner'],
  delhi: ['Malviya Nagar', 'Lajpat Nagar', 'Hauz Khas', 'Kalkaji'],
  mumbai: ['Andheri West', 'Bandra East', 'Powai', 'Goregaon'],
};
// Likely employers by job title. The first pattern that matches the job wins.
const EMPLOYERS: [RegExp, string[]][] = [
  [
    /developer|software|engineer.*(software|backend|frontend)|data|analyst|scientist|product manager|it\b/i,
    ['a fintech startup', 'a SaaS startup', 'Infosys', 'Zomato', 'Razorpay', 'an edtech company'],
  ],
  [/mechanical|civil|electrical|engineer/i, ['Maruti Suzuki', 'L&T', 'Tata Motors', 'an EV startup']],
  [/design/i, ['a design studio', 'a SaaS startup', 'Swiggy', 'an agency']],
  [/account|finance|ca\b|chartered|bank/i, ['Deloitte', 'EY', 'HDFC Bank', 'KPMG']],
  [/doctor|resident|nurse|medical/i, ['Medanta', 'Fortis', 'Max Hospital']],
  [/architect/i, ['an architecture firm', 'a real estate developer']],
  [/market|sales|brand|content|creator/i, ['a D2C brand', 'an ad agency', 'Zomato', 'a media startup']],
];
// Returns a believable employer for this job, chosen by the seed so it stays the same.
function employerFor(job: string, seed: number): string {
  const list = EMPLOYERS.find(([re]) => re.test(job))?.[1] ?? ['a startup', 'an MNC'];
  return list[seed % list.length]!;
}
// Hometowns a demo flatmate can come from.
const HOMETOWNS = [
  'Jaipur',
  'Lucknow',
  'Indore',
  'Chandigarh',
  'Dehradun',
  'Nagpur',
  'Bhopal',
  'Kochi',
  'Patna',
  'Nashik',
];
// Weekend hobbies in English. HOBBIES_HI below has the same items in the same order, in Hinglish.
const HOBBIES_EN = [
  'badminton on weekends',
  'trying new cafes',
  'long drives',
  'reading thrillers',
  'cooking new recipes',
  'gaming on the weekends',
  'trekking',
  'binge watching series',
];
// Hinglish versions of HOBBIES_EN, same order so one index works for both.
const HOBBIES_HI = [
  'weekend pe badminton',
  'naye cafes try karna',
  'long drives',
  'thriller novels padhna',
  'nayi recipes try karna',
  'weekend pe gaming',
  'trekking',
  'series binge karna',
];

/** Stable life facts for one demo flatmate, so their answers never contradict each other. */
export type Life = {
  company: string;
  office: string;
  area: string;
  commute: number;
  wfhDays: number;
  hometown: string;
  hobbyIdx: number;
  share: number;
  bhk: number;
  flatRent: number;
  deposit: number;
  furnished: boolean;
  startTime: string;
  endTime: string;
  gymMorning: boolean;
  maid: boolean;
  cook: boolean;
};

/**
 * Works out a demo flatmate's life facts from their persona and seed.
 * The same persona always gives the same result, so the chat stays consistent.
 * The rent share is the middle of their budget, kept between 12k and 35k.
 */
export function lifeOf(p: Persona): Life {
  const key = p.city.trim().toLowerCase();
  const s = p.seed;
  const share = Math.round((p.budgetMin + p.budgetMax) / 2 / 1000) * 1000 || 18000;
  const bhk = s % 3 === 0 ? 3 : 2;
  return {
    company: employerFor(p.job, s),
    office: pickSeeded(OFFICES[key] ?? ['the main business district'], s, 2),
    area: pickSeeded(AREAS[key] ?? ['a central area'], s, 3),
    commute: 15 + (s % 4) * 10,
    wfhDays: 1 + (s % 3),
    hometown: pickSeeded(HOMETOWNS, s, 4),
    hobbyIdx: s % HOBBIES_EN.length,
    share: Math.min(Math.max(share, 12000), 35000),
    bhk,
    flatRent: Math.min(Math.max(share, 12000), 35000) * bhk,
    deposit: 2 + (s % 2),
    furnished: s % 2 === 0,
    startTime: p.early ? '9:30' : '11',
    endTime: p.early ? '6:30' : '8',
    gymMorning: p.early,
    maid: true,
    cook: s % 2 === 1,
  };
}

// Formats rupees the way people text them, e.g. 18000 to "18k".
const k = (n: number) => `${Math.round(n / 1000)}k`;

// ---------- intents ----------
// Order matters only for ties; up to two matched intents are answered per message.

/**
 * All topics the engine can answer. Each entry has English and Hinglish trigger patterns and
 * a few possible answers. Pairs like "karta/karti" are resolved to the speaker's gender later.
 */
const INTENTS: Intent[] = [
  {
    id: 'bot',
    en: /\b(are you (a )?(bot|ai|robot|real)|is this (a )?bot|chatgpt)\b/i,
    hi: /\b(bot ho|ai ho|real ho|insaan ho)\b/i,
    reply: {
      en: [
        'haha why, do I reply too fast? 😂',
        'lol last I checked I was a person who needs chai to function ☕',
      ],
      hi: [
        'haha kyun, main bahut fast reply karta/karti hoon kya? 😂',
        'lol chai ke bina main kuch nahi hoon, bot kaise hounga/hoongi ☕',
      ],
    },
  },
  {
    id: 'doing_now',
    en: /\b(what('?s| are) you (doing|upto|up to)|wyd|wud|what r u doing|busy\??)\b/i,
    hi: /\b(kya kar (rahe|rahi|raha|rhe|rhi|rha)|kya kr (rhe|rhi|rha|rahe)|kya chal raha|busy ho|kya kar rhe)\b/i,
    reply: { en: [(c) => doingNow(c, 'en')], hi: [(c) => doingNow(c, 'hi')] },
    ask: { en: ['what about you?', 'wbu? 😄'], hi: ['tum kya kar rahe ho?', 'aur tum? 😄'] },
  },
  {
    id: 'how_are_you',
    en: /\b(how are you|how r u|how('?s| is) it going|how('?s| was| is) (your )?day|you good|all good\??|how have you been)\b/i,
    hi: /\b(kaise ho|kaisi ho|kya haal|kya scene|sab (badhiya|theek|thik)|kaisa (raha|tha) din|tum kaise)\b/i,
    reply: {
      en: [
        'all good! bit tired from work but good 😮‍💨',
        'doing well 😄 just got done with work',
        'pretty good! had a long day though',
      ],
      hi: [
        'sab badhiya! kaam se thoda thak gaya/gayi but theek 😮‍💨',
        'mast hoon 😄 abhi kaam khatam hua',
        'achha hoon! din lamba tha thoda',
      ],
    },
    ask: { en: ['how’s your day going?', 'how about you?'], hi: ['tumhara din kaisa tha?', 'tum batao?'] },
  },
  {
    id: 'job',
    en: /\b(what do you do(?! (on|in|for|during|after|at)\b)|what('?s| is) your (job|work|profession)|where do you work|you work|working as|which field|your role)\b/i,
    hi: /\b(kya karte|kya karti|kya krte|kya krti|kaam kya|job kya|kahan kaam|kis company|kya kaam)\b/i,
    reply: {
      en: [
        (c) => `I’m a ${c.p.job.toLowerCase()} at ${c.life.company} 💼`,
        (c) => `${c.p.job.toLowerCase()} at ${c.life.company}, been there almost 2 years now`,
      ],
      hi: [
        (c) => `main ${c.life.company} mein ${c.p.job.toLowerCase()} hoon 💼`,
        (c) => `${c.life.company} mein ${c.p.job.toLowerCase()} hoon, almost 2 saal ho gaye`,
      ],
    },
    ask: {
      en: ['what do you do?', 'and you, what’s your work?'],
      hi: ['tum kya karte/karti ho?', 'tumhara kaam kya hai?'],
    },
  },
  {
    id: 'company',
    en: /\b(which company|company name|startup|mnc|your company)\b/i,
    hi: /\b(company kaunsi|kaunsi company|company ka naam)\b/i,
    reply: {
      en: [(c) => `${c.life.company}, it’s a nice team honestly 🙂`],
      hi: [(c) => `${c.life.company}, team achhi hai honestly 🙂`],
    },
  },
  {
    id: 'office',
    en: /\b(office (is )?(where|location|kahan)|where('?s| is) (your )?office|office located|commute|travel to (work|office)|how far)\b/i,
    hi: /\b(office kahan|office kidhar|office kitna door|commute)\b/i,
    reply: {
      en: [
        (c) => `office is in ${c.life.office}, so somewhere within ${c.life.commute} mins would be ideal 🚇`,
        (c) => `${c.life.office}, I’d like to keep the commute under ${c.life.commute + 10} mins`,
      ],
      hi: [
        (c) => `office ${c.life.office} mein hai, toh ${c.life.commute} min ke andar ho toh best 🚇`,
        (c) => `${c.life.office}, commute ${c.life.commute + 10} min se zyada nahi chahiye`,
      ],
    },
    ask: { en: ['where’s your office?'], hi: ['tumhara office kahan hai?'] },
  },
  {
    id: 'wfh',
    en: /\b(wfh|work from home|remote|hybrid|office daily|go to office)\b/i,
    hi: /\b(ghar se kaam|wfh|office jaate|office jaati|roz office)\b/i,
    reply: {
      en: [
        (c) =>
          `hybrid, I wfh ${c.life.wfhDays} day${c.life.wfhDays > 1 ? 's' : ''} a week, I just need a quiet corner on those days 🎧`,
      ],
      hi: [(c) => `hybrid hai, hafte mein ${c.life.wfhDays} din wfh, us din bas thodi shaanti chahiye 🎧`],
    },
    ask: { en: ['are you wfh or office?'], hi: ['tum wfh ho ya office?'] },
  },
  {
    id: 'budget',
    en: /\b(budget|rent|how much (is|will|would)? ?(the )?(rent|it cost|per month)|price|afford|per month|monthly)\b|₹|\b\d+\s?k\b/i,
    hi: /\b(budget|kiraya|rent|kitne ka|paisa|paise)\b|kitna (budget|rent|kiraya)/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? `total rent is ${k(c.life.flatRent)} for the ${c.life.bhk}bhk, so your share would be around ${k(c.life.share)} 💸`
            : `I’m looking at ${k(c.p.budgetMin)} to ${k(c.p.budgetMax)} for my share 💸`,
        (c) => `budget wise ${k(c.life.share)} ish works for me, a bit flexible for the right place`,
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? `${c.life.bhk}bhk ka total rent ${k(c.life.flatRent)} hai, toh tumhara share around ${k(c.life.share)} aayega 💸`
            : `mera budget ${k(c.p.budgetMin)} se ${k(c.p.budgetMax)} hai apne share ka 💸`,
        (c) => `${k(c.life.share)} ke aas paas theek hai, achhi jagah ho toh thoda flexible hoon`,
      ],
    },
    ask: {
      en: ['what’s your budget?', 'what range are you looking at?'],
      hi: ['tumhara budget kitna hai?', 'tum kitna dekh rahe ho?'],
    },
  },
  {
    id: 'split',
    en: /\b(split|share (the )?(rent|bills|expenses)|50.?50|divide|equally)\b/i,
    hi: /\b(split|aadha|barabar|share kar)\b/i,
    reply: {
      en: ['50/50 on rent and bills works for me, we can use splitwise 🤝'],
      hi: ['rent aur bills 50/50 kar lenge, splitwise use kar lenge 🤝'],
    },
  },
  {
    id: 'deposit',
    en: /\b(deposit|advance|security)\b/i,
    hi: /\b(deposit|advance|security)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? `deposit is ${c.life.deposit} months, we can split that too`
            : 'usually it’s 2 months around here, we’d split it',
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? `deposit ${c.life.deposit} mahine ka hai, woh bhi split kar lenge`
            : 'yahan usually 2 mahine ka hota hai, split kar lenge',
      ],
    },
  },
  {
    id: 'broker',
    en: /\b(broker|brokerage|nobroker|agent)\b/i,
    hi: /\b(broker|dalali|brokerage)\b/i,
    reply: {
      en: [
        'no broker, it’s directly with the owner 🙌',
        'I’d rather avoid brokerage honestly, owner direct is best',
      ],
      hi: ['broker nahi hai, seedha owner se 🙌', 'brokerage se bachna hai honestly, owner direct best hai'],
    },
  },
  {
    id: 'flat',
    en: /\b(flat|apartment|bhk|room|place|house|society|how big|size)\b/i,
    hi: /\b(flat|ghar|kamra|room|bhk|society|jagah)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? `it’s a ${c.life.bhk}bhk in ${c.life.area}, ${c.life.furnished ? 'fully furnished' : 'semi furnished'}, your room has an attached washroom and a balcony 🏠`
            : `I don’t have a place yet, looking for a 2 or 3bhk around ${c.life.area} 🏠`,
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? `${c.life.area} mein ${c.life.bhk}bhk hai, ${c.life.furnished ? 'fully furnished' : 'semi furnished'}, tumhare room mein attached washroom aur balcony hai 🏠`
            : `abhi flat nahi hai, ${c.life.area} ke paas 2 ya 3bhk dhundh raha/rahi hoon 🏠`,
      ],
    },
    ask: {
      en: ['do you already have a place or are you looking too?'],
      hi: ['tumhare paas flat hai ya tum bhi dhundh rahe ho?'],
    },
  },
  {
    id: 'area',
    en: /\b(location|area|locality|which sector|nearby|metro|neighbou?rhood|where is (the|your) (flat|place|room)|which part)\b/i,
    hi: /\b(area|location|sector|metro|kaunsa area|kis area|flat kahan|ghar kahan)\b/i,
    reply: {
      en: [
        (c) => `${c.life.area}, metro is about 10 mins walk 📍`,
        (c) => `around ${c.life.area}, close to markets and the metro`,
      ],
      hi: [
        (c) => `${c.life.area}, metro 10 min walk hai 📍`,
        (c) => `${c.life.area} ke paas, market aur metro dono paas hain`,
      ],
    },
    ask: { en: ['which area are you looking at?'], hi: ['tum kaunsa area dekh rahe ho?'] },
  },
  {
    id: 'amenities',
    en: /\b(wifi|internet|ac|air ?con|parking|lift|gym in|power backup|geyser|fridge|washing machine|furnished)\b/i,
    hi: /\b(wifi|internet|ac|parking|lift|power backup|geyser|fridge|washing machine)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? 'yes, wifi, ac in both rooms, fridge, washing machine and power backup 👍 parking is there too'
            : 'no flat yet, but wifi and ac are non negotiable for me in whatever we take 😅',
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? 'haan wifi, dono rooms mein ac, fridge, washing machine aur power backup sab hai 👍 parking bhi hai'
            : 'abhi flat nahi hai, but wifi aur ac toh chahiye hi jo bhi lenge 😅',
      ],
    },
  },
  {
    id: 'maid',
    en: /\b(maid|house ?help|cleaning lady|didi|bai|cook (comes|for us|available)|is there a cook)\b/i,
    hi: /\b(maid|bai|didi|khana banane wali|safai wali|cook (hai|rakha|aata|aati))\b/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? `there’s a maid for cleaning${c.life.cook ? ' and a cook for dinner' : ''}, around 3k each per month`
            : 'we can keep a maid for cleaning, usually around 3k a month split',
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? `safai ke liye didi aati hain${c.life.cook ? ' aur dinner ke liye cook bhi' : ''}, har ek ka around 3k mahina`
            : 'safai ke liye didi rakh lenge, 3k ke aas paas mahina split kar lenge',
      ],
    },
  },
  {
    id: 'bills',
    en: /\b(bill|bills|electricity|light bill|utilities|maintenance)\b/i,
    hi: /\b(bill|bijli|light ka bill|maintenance)\b/i,
    reply: {
      en: ['electricity is usually 1.5 to 3k each depending on ac use ⚡', 'bills we split equally, simple'],
      hi: ['bijli usually 1.5 se 3k each, ac pe depend karta hai ⚡', 'bills barabar split, simple'],
    },
  },
  {
    id: 'move',
    en: /\b(move in|moving|shift|when (can|do) you|available from|start date|from when)\b/i,
    hi: /\b(shift|kab se|kab tak|move|kab aa)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? 'room is free from next month, the 1st works best 🗓️'
            : 'I want to move in by early next month 🗓️',
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? 'room next month se khali hai, 1 tareekh best rahegi 🗓️'
            : 'next month ki shuruaat tak shift hona hai 🗓️',
      ],
    },
    ask: { en: ['when are you planning to move?'], hi: ['tum kab shift karna chahte ho?'] },
  },
  {
    id: 'lease',
    en: /\b(lease|agreement|contract|lock.?in|notice period|how long)\b/i,
    hi: /\b(lease|agreement|lock in|notice)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? '11 month agreement, 1 month notice period, pretty standard'
            : 'an 11 month agreement is fine with me, I plan to stay at least a year',
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? '11 mahine ka agreement hai, 1 mahina notice, normal sa hai'
            : '11 mahine ka agreement theek hai, kam se kam ek saal rukna hai',
      ],
    },
  },
  {
    id: 'visit',
    en: /\b(visit|see the (flat|place|room)|come over|check (it|the place) out|meet (up|this|on|at|tomorrow|today|sometime)|let'?s meet|can we meet|coffee|catch up)\b/i,
    hi: /\b(milte|milo|milna|dekhne aa|flat dekh|chai pe|coffee)\b/i,
    reply: {
      en: [
        'sure! this saturday around 11? we can grab coffee after ☕',
        'yes let’s do it, weekend works best for me 🙌',
      ],
      hi: [
        'haan pakka! saturday 11 baje? baad mein coffee bhi ☕',
        'bilkul, weekend best rahega mere liye 🙌',
      ],
    },
  },
  {
    id: 'call',
    en: /\b(call|number|whatsapp|phone|contact|insta|instagram)\b/i,
    hi: /\b(call|number|whatsapp|phone|insta)\b/i,
    reply: {
      en: ['let’s chat here a bit more first, then a quick video call this weekend? 😊'],
      hi: ['pehle thoda yahin baat karte hain, phir weekend pe video call? 😊'],
    },
  },
  {
    id: 'photos',
    en: /\b(photo|photos|pic|pics|picture|images|video of)\b/i,
    hi: /\b(photo|pic|tasveer|video)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.hasFlat
            ? 'yes I’ll take some tonight and share, the light in the evening is better 📸'
            : 'once I shortlist places I’ll share pics for sure 📸',
      ],
      hi: [
        (c) =>
          c.p.hasFlat
            ? 'haan aaj raat kuch pics le ke bhejta/bhejti hoon 📸'
            : 'jab shortlist karunga/karungi tab pics pakka share karunga/karungi 📸',
      ],
    },
  },
  {
    id: 'hometown',
    en: /\b(where are you from|hometown|native|originally from|which state|grew up)\b/i,
    hi: /\b(kahan se ho|kahan ke ho|kahan ki ho|ghar kahan|native)\b/i,
    reply: {
      en: [(c) => `originally from ${c.life.hometown}, moved here for work 🙂`],
      hi: [(c) => `main ${c.life.hometown} se hoon, kaam ke liye yahan aaya/aayi 🙂`],
    },
    ask: { en: ['where are you from?'], hi: ['tum kahan se ho?'] },
  },
  {
    id: 'age',
    en: /\b(how old|your age|age\?)\b/i,
    hi: /\b(umar|age kitni|kitne saal)\b/i,
    reply: { en: [(c) => `${(c.p.seed % 5) + 24} 😄`], hi: [(c) => `${(c.p.seed % 5) + 24} 😄`] },
  },
  {
    id: 'family',
    en: /\b(family|parents|mom|dad|siblings)\b/i,
    hi: /\b(family|ghar wale|mummy|papa|bhai|behen)\b/i,
    reply: {
      en: ['parents visit maybe once or twice a year for a few days, hope that’s okay 🙂'],
      hi: ['mummy papa saal mein ek do baar kuch din ke liye aate hain, chalega na? 🙂'],
    },
  },
  {
    id: 'food',
    en: /\b(cook|cooking|food|eat|dinner|lunch|breakfast|maggi|order in|swiggy|zomato|tiffin)\b/i,
    hi: /\b(khana|khaana|cook|banate|banati|banana|nashta|dinner|lunch|tiffin|swiggy)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.cooking
            ? 'I cook most nights, simple stuff like dal chawal, pasta on weekends 😋'
            : 'honestly I order in a lot 🙈 but I always clean up after',
      ],
      hi: [
        (c) =>
          c.p.cooking
            ? 'main zyada tar raat ko khana bana leta/leti hoon, simple dal chawal, weekend pe pasta 😋'
            : 'sach bataun toh zyada order karta/karti hoon 🙈 but baad mein saaf kar deta/deti hoon',
      ],
    },
    ask: { en: ['do you cook?'], hi: ['tum khana banate ho?'] },
  },
  {
    id: 'diet',
    en: /\b(veg|vegetarian|non.?veg|egg|chicken|meat|vegan|jain)\b/i,
    hi: /\b(veg|non veg|anda|chicken|meat)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.veg
            ? 'I’m vegetarian, but totally fine if you cook non veg, just separate utensils maybe 🙂'
            : 'I eat everything, no restrictions 🍗',
      ],
      hi: [
        (c) =>
          c.p.veg
            ? 'main veg hoon, but tum non veg banao toh koi dikkat nahi, bas bartan alag 🙂'
            : 'main sab khata/khaati hoon, koi restriction nahi 🍗',
      ],
    },
  },
  {
    id: 'clean',
    en: /\b(clean|tidy|mess|messy|dishes|chores|organi[sz]ed|neat)\b/i,
    hi: /\b(safai|saaf|ganda|bartan|tidy)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.cleanliness >= 4
            ? 'I’m pretty tidy ngl 🧹 dishes don’t stay in the sink overnight'
            : 'I’m clean but not obsessive, weekly deep clean works for me',
      ],
      hi: [
        (c) =>
          c.p.cleanliness >= 4
            ? 'main kaafi saaf rehta/rehti hoon 🧹 bartan raat bhar sink mein nahi chhodta/chhodti'
            : 'saaf rehta/rehti hoon but obsessive nahi, weekly deep clean theek hai',
      ],
    },
    ask: { en: ['how are you with cleaning?'], hi: ['tum safai ke maamle mein kaise ho?'] },
  },
  {
    id: 'schedule',
    en: /\b(schedule|routine|timings?|what time do you|sleep|wake up|night owl|early bird|morning person|late night|office hours)\b/i,
    hi: /\b(routine|kitne baje|sote|soti|sona|uthte|uthti|timing)\b/i,
    reply: {
      en: [
        (c) =>
          `office is ${c.life.startTime} to ${c.life.endTime}, ${c.p.early ? 'I’m up by 6:30 and asleep by 11' : 'I sleep late, around 1, but I’m quiet'} 😴`,
      ],
      hi: [
        (c) =>
          `office ${c.life.startTime} se ${c.life.endTime} hai, ${c.p.early ? 'subah 6:30 uthta/uthti hoon aur 11 tak so jaata/jaati hoon' : 'raat ko 1 baje tak sota/soti hoon but shor nahi karta/karti'} 😴`,
      ],
    },
    ask: { en: ['what’s your routine like?'], hi: ['tumhara routine kaisa hai?'] },
  },
  {
    id: 'gym',
    en: /\b(gym|workout|fitness|run|running|yoga|exercise)\b/i,
    hi: /\b(gym|workout|yoga|exercise|daudna)\b/i,
    reply: {
      en: [
        (c) =>
          c.life.gymMorning
            ? 'gym at 7 before work, it keeps me sane 💪'
            : 'evening gym after work, around 8',
      ],
      hi: [
        (c) =>
          c.life.gymMorning
            ? 'subah 7 baje gym, kaam se pehle 💪'
            : 'shaam ko kaam ke baad gym, 8 baje ke aas paas',
      ],
    },
  },
  {
    id: 'weekend',
    en: /\b(weekends?|saturdays?|sundays?|free time|hobbies|hobby|for fun|after work)\b/i,
    hi: /\b(weekend|shanivaar|ravivaar|free time|shauk|hobby)\b/i,
    reply: {
      en: [(c) => `weekends are usually ${HOBBIES_EN[c.life.hobbyIdx]} and catching up on sleep 😄`],
      hi: [(c) => `weekend pe zyada tar ${HOBBIES_HI[c.life.hobbyIdx]} aur neend poori karna 😄`],
    },
    ask: { en: ['what do you do on weekends?'], hi: ['tum weekend pe kya karte ho?'] },
  },
  {
    id: 'smoke',
    en: /\b(smoke|smoking|cigarette|vape)\b/i,
    hi: /\b(smoke|cigarette|sutta)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.smoking
            ? 'I smoke occasionally but only outside, never inside 🚭'
            : 'I don’t smoke and would prefer a no smoking flat 🚭',
      ],
      hi: [
        (c) =>
          c.p.smoking
            ? 'kabhi kabhi smoke karta/karti hoon but bahar, andar kabhi nahi 🚭'
            : 'main smoke nahi karta/karti, flat mein no smoking chahiye 🚭',
      ],
    },
  },
  {
    id: 'drink',
    en: /\b(drink|drinking|alcohol|beer|daaru|party|parties)\b/i,
    hi: /\b(daaru|sharab|beer|drink|party)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.drinking
            ? 'occasional drinks with friends, nothing crazy 🍻'
            : 'I don’t drink but don’t mind if you do, just no loud parties on weeknights',
      ],
      hi: [
        (c) =>
          c.p.drinking
            ? 'kabhi kabhi dosto ke saath, kuch crazy nahi 🍻'
            : 'main nahi peeta/peeti but tum piyo toh chalega, bas weekdays pe loud party nahi',
      ],
    },
  },
  {
    id: 'guests',
    en: /\b(guests?|friends (coming )?over|people over|visitors?|girlfriend|boyfriend|partner|overnight|sleepover)\b/i,
    hi: /\b(dost aa|guest|mehmaan|girlfriend|boyfriend|raat ruk)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.guests >= 3
            ? 'friends coming over is totally fine, just a heads up 🙂'
            : 'friends over is fine occasionally, overnight guests maybe with a heads up',
      ],
      hi: [
        (c) =>
          c.p.guests >= 3
            ? 'dost aa sakte hain bilkul, bas pehle bata dena 🙂'
            : 'kabhi kabhi dost aa sakte hain, raat rukna ho toh pehle bata dena',
      ],
    },
  },
  {
    id: 'pets',
    en: /\b(pet|pets|dog|cat|puppy|kitten)\b/i,
    hi: /\b(pet|kutta|billi|dog|cat)\b/i,
    reply: {
      en: [
        (c) =>
          c.p.pets ? 'omg I love pets 🐶 do you have one?' : 'no pets myself but a chill one is fine 🐾',
      ],
      hi: [
        (c) =>
          c.p.pets
            ? 'omg mujhe pets bahut pasand hain 🐶 tumhare paas hai?'
            : 'mere paas pet nahi hai but chill wala chalega 🐾',
      ],
    },
  },
  {
    id: 'music',
    en: /\b(music|noise|loud|quiet|speaker|guitar)\b/i,
    hi: /\b(music|gaana|shor|awaaz|quiet)\b/i,
    reply: {
      en: ['I like music but mostly on headphones 🎧 quiet after 11 works for me'],
      hi: ['music pasand hai but headphones pe 🎧 11 ke baad shaanti chahiye'],
    },
  },
  {
    id: 'gender_pref',
    en: /\b(only (girls|boys|men|women)|girls only|boys only|gender)\b/i,
    hi: /\b(sirf ladke|sirf ladkiyan|ladke hi|ladkiyan hi)\b/i,
    reply: {
      en: ['yeah same gender flatmates feels most comfortable for me too'],
      hi: ['haan same gender flatmate mere liye bhi comfortable hai'],
    },
  },
  {
    id: 'compliment',
    en: /\b(nice|cool|great|awesome|perfect|sounds good|amazing|love that|good to know)\b/i,
    hi: /\b(badhiya|mast|zabardast|sahi hai|achha hai|perfect)\b/i,
    reply: {
      en: ['right? 😄', 'haha glad you think so', 'yess 🙌'],
      hi: ['hai na? 😄', 'haha achha laga sunke', 'haan yaar 🙌'],
    },
  },
  {
    id: 'thanks',
    en: /\b(thanks|thank you|thx|ty)\b/i,
    hi: /\b(shukriya|dhanyavad|thanks)\b/i,
    reply: { en: ['anytime 😊', 'no worries at all 🙌'], hi: ['arre koi baat nahi 😊', 'anytime yaar 🙌'] },
  },
  {
    id: 'bye',
    en: /\b(bye|gtg|good ?night|gn|ttyl|see you|talk later|catch you)\b/i,
    hi: /\b(bye|chalo|good night|baad mein|kal baat|milte hain)\b/i,
    reply: {
      en: ['byee 👋 talk soon!', 'good night 🌙 ttyl', 'cool, catch you later 😊'],
      hi: [
        'chalo bye 👋 baad mein baat karte hain',
        'good night 🌙 kal baat karte hain',
        'theek hai, baad mein milte hain 😊',
      ],
    },
  },
  {
    id: 'laugh',
    en: /\b(lol|haha+|hehe|lmao|rofl)\b|😂|🤣/i,
    hi: /\b(haha+|lol|hehe)\b|😂|🤣/i,
    reply: {
      en: ['hahaha 😂', 'lol right', 'haha same'],
      hi: ['hahaha 😂', 'lol sahi hai', 'haha same yaar'],
    },
  },
  {
    id: 'agree',
    en: /^(ok|okay|okk+|k|sure|yes|yeah|yep|alright|done|cool)\b[\s!.]*$/i,
    hi: /^(haan|ha|theek|thik|achha|acha|accha|ok|thik hai|theek hai|chalo)\b[\s!.]*$/i,
    reply: { en: ['cool 👍', 'great 😊', 'perfect'], hi: ['badhiya 👍', 'chalo theek 😊', 'perfect'] },
  },
  {
    id: 'greet',
    en: /^(hi+|hey+|hello+|yo|hola|heyy+|good (morning|evening|afternoon))\b/i,
    hi: /^(hi+|hey+|hello+|namaste|namaskar)\b/i,
    reply: {
      en: ['heyy 😄', 'hello hello 👋', 'hiii 😊'],
      hi: ['heyy 😄 kaise ho?', 'hello hello 👋', 'hiii 😊'],
    },
  },
];

// ---------- helpers ----------

// Answers "what are you doing" based on the hour in India, so the reply fits the time of day.
function doingNow(c: Ctx, lang: Lang): string {
  const h = c.hour;
  if (lang === 'hi') {
    if (h < 9)
      return c.life.gymMorning
        ? 'abhi gym se aaya/aayi, office ke liye ready ho raha/rahi hoon 🏃'
        : 'abhi utha/uthi hoon, chai bana raha/rahi hoon ☕';
    if (h < 13) return 'office mein hoon, ek meeting se abhi nikla/nikli 💻';
    if (h < 15) return 'lunch break pe hoon, khana kha raha/rahi hoon 🍱';
    if (h < 19) return 'kaam kar raha/rahi hoon, bas ek task khatam karna hai 💻';
    if (h < 22)
      return c.p.cooking
        ? 'abhi ghar pahuncha/pahunchi, dinner bana raha/rahi hoon 🍳'
        : 'ghar aaya/aayi, dinner order kiya hai 🍕';
    return 'bas netflix laga ke chill kar raha/rahi hoon 📺';
  }
  if (h < 9)
    return c.life.gymMorning
      ? 'just got back from the gym, getting ready for work 🏃'
      : 'just woke up, making chai ☕';
  if (h < 13) return 'at work, just got out of a meeting 💻';
  if (h < 15) return 'on lunch break rn 🍱';
  if (h < 19) return 'still working, wrapping up a task 💻';
  if (h < 22) return c.p.cooking ? 'just got home, making dinner 🍳' : 'just got home, ordered dinner 🍕';
  return 'just chilling with some netflix 📺';
}

// Common Hindi words written in Roman script. Used to guess if a message is Hinglish.
const HINGLISH =
  /\b(hai|hain|ho|hoon|hu|kya|kyu|kyun|nahi|nhi|haan|acha|accha|achha|theek|thik|yaar|yar|bhai|kaise|kaisa|kaisi|kab|kahan|kidhar|mein|mujhe|tum|tumhe|tumhara|aap|apna|mera|kar|karo|karte|karti|krte|krti|kr|raha|rahi|rha|rhi|rhe|rahe|wala|wali|kitna|kitne|bahut|bohot|bilkul|matlab|chalo|abhi|kal|khana|khaana|banate|banati|kiraya|safai|saaf|subah|raat|sona|milte|milo|shukriya|haal|koi|sab|bas|thoda|zyada|jaldi|pakka|sahi|batao|bolo|kaunsa|kaunsi|lagta|chahiye|dekh|dekho)\b/gi;

/**
 * Guesses if a message is written in Hinglish. Two or more Hindi words is enough, or one Hindi word
 * in a very short message (4 words or less), like "kaise ho".
 */
export function isHinglish(text: string): boolean {
  const hits = text.match(HINGLISH)?.length ?? 0;
  const words = text.trim().split(/\s+/).length;
  return hits >= 2 || (hits === 1 && words <= 4);
}

/** Resolve "karta/karti" style pairs to the speaker's gender (male/female order). */
const genderize = (s: string, female: boolean) =>
  s.replace(/\b([a-z]+)\/([a-z]+)\b/gi, (_, m: string, w: string) => (female ? w : m));
// Tidies a reply line: turns any em or en dash into a comma and removes extra spaces.
const clean = (s: string) =>
  s
    .replace(/\s*[\u2014\u2013]\s*/g, ', ')
    .replace(/\s+,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim();

/** Small human texting habits: some lowercase starts, no trailing full stop, rare typo + "*fix" follow-up. */
function humanize(lines: string[], rand: () => number): string[] {
  const out: string[] = [];
  for (const line of lines) {
    let l = line.replace(/\.$/, '');
    // Only lowercase an ordinary capitalised word, never names or acronyms ("DLF", "Cyber City").
    if (rand() < 0.5 && /^[A-Z][a-z’']+\b/.test(l) && !/^(I|I’m|I'm|I’d|I'd)\b/.test(l))
      l = l.charAt(0).toLowerCase() + l.slice(1);
    // Now and then, make a small typo in a long word and send the fix as a second bubble.
    const words = l.split(' ');
    const victim = words.findIndex((w) => /^[a-z]{6,}$/.test(w));
    if (rand() < 0.05 && victim >= 0) {
      const w = words[victim]!;
      const typo = w.slice(0, 2) + w[3] + w[2] + w.slice(4); // swap two letters, like a fast thumb would
      words[victim] = typo;
      out.push(words.join(' '), `*${w}`);
    } else out.push(l);
  }
  return out;
}

/**
 * Compose the reply bubbles for one incoming message.
 * `history` = the demo flatmate's earlier lines in this chat (avoid repeats);
 * `answered` = intents already answered (a repeat question gets "like I said" framing).
 */
export function composeChatReply(
  text: string,
  p: Persona,
  opts: { history?: string[]; answered?: Set<string>; hour?: number; rand?: () => number } = {},
): { lines: string[]; intents: string[] } {
  // Step 1: set up. `rand` can be passed in so tests get repeatable results.
  const rand = opts.rand ?? Math.random;
  const lang: Lang = isHinglish(text) ? 'hi' : 'en';
  const ctx: Ctx = { p, life: lifeOf(p), lang, hour: opts.hour ?? istHour() };
  const used = new Set(opts.history ?? []);
  const answered = opts.answered ?? new Set<string>();
  const t = text.trim();
  // Fixes gender word pairs and tidies the text.
  const g = (s: string) => clean(genderize(s, p.female));
  // Turns a reply template into final text.
  const render = (line: Line) => g(typeof line === 'function' ? line(ctx) : line);
  // Picks a random line this flatmate has not said yet in this chat, if there is one.
  const fresh = (lines: Line[]) => {
    const all = lines.map(render);
    const unused = all.filter((l) => !used.has(l));
    return (unused.length ? unused : all)[Math.floor(rand() * (unused.length ? unused.length : all.length))]!;
  };

  // A message that is only emoji gets an emoji back.
  if (/^\p{Extended_Pictographic}+$/u.test(t))
    return { lines: [['😂😂', '🙌', '😄', '❤️', '😅'][Math.floor(rand() * 5)]!], intents: ['emoji'] };

  // Step 2: find every topic the message matches, in either language.
  const hits = INTENTS.filter((i) => i.en.test(t) || (i.hi?.test(t) ?? false));
  // Step 3: choose up to two topics to answer. Small talk (greeting, laugh, ok) only leads when
  // nothing more useful was asked.
  const smalltalk = new Set(['greet', 'laugh', 'agree', 'compliment']);
  const substantive = hits.filter((i) => !smalltalk.has(i.id));
  let chosen = (substantive.length ? substantive : hits.slice(0, 1)).slice(0, 2);
  // A few topics overlap, so we drop the weaker one.
  // "can we meet this weekend" is a plan, not a hobby question
  if (chosen.some((i) => i.id === 'visit')) chosen = chosen.filter((i) => i.id !== 'weekend');
  // "how much is the deposit" is about the deposit, not the general budget
  if (chosen.some((i) => i.id === 'deposit' || i.id === 'bills' || i.id === 'maid'))
    chosen = chosen.filter((i) => i.id !== 'budget');
  // "which company do you work at" is about the company, the job line would repeat it
  if (chosen.some((i) => i.id === 'company')) chosen = chosen.filter((i) => i.id !== 'job');

  // Step 4: write the answers. A real question that starts with "hi" gets a quick "hey" first.
  // If a topic was already answered earlier, we sometimes add "like I said".
  const lines: string[] = [];
  if (substantive.length && hits.some((i) => i.id === 'greet'))
    lines.push(lang === 'hi' ? 'hey 😄' : 'hey 😄');
  for (const intent of chosen) {
    const answer = fresh(intent.reply[lang]);
    lines.push(
      answered.has(intent.id) && rand() < 0.6
        ? lang === 'hi'
          ? `jaise bataya tha, ${answer}`
          : `like I said, ${answer}`
        : answer,
    );
  }

  // Step 5: no topic matched, so send a friendly generic reply that fits a question or a statement.
  if (!lines.length) {
    lines.push(
      fresh(
        t.endsWith('?')
          ? lang === 'hi'
            ? [
                'hmm achha sawaal hai 🤔 mostly haan',
                'depend karta hai, tum kya sochte ho? 😄',
                'haha main bhi yahi poochne wala/wali tha/thi 😂',
              ]
            : [
                'hmm good question 🤔 I’d say mostly yes',
                'honestly depends, what do you think? 😄',
                'haha I was about to ask you the same 😂',
              ]
          : lang === 'hi'
            ? [
                'haha sahi hai 😂',
                'achha laga sunke 😊 aur batao',
                'ooh interesting 👀',
                'same yaar 🙌',
                'samajh gaya/gayi 👍',
              ]
            : [
                'haha true 😂',
                'that’s nice 😊 tell me more',
                'ooh interesting 👀',
                'same here honestly 🙌',
                'makes sense 👍',
              ],
      ),
    );
  }

  // Step 6: keep the chat going. About half the time, ask about the same topic back, or else a general
  // flatmate question. We skip this after a goodbye or a thank you, or if the reply already asks something.
  const closing = chosen.some((i) => i.id === 'bye' || i.id === 'thanks');
  const asksAlready = lines.some((l) => l.includes('?'));
  if (!closing && !asksAlready && rand() < 0.55) {
    const topical = chosen.map((i) => i.ask?.[lang]).find(Boolean);
    const general =
      lang === 'hi'
        ? [
            'flatmate mein kya dhundh rahe ho btw?',
            'kab tak shift karna hai tumhe?',
            'tum kaunsa area dekh rahe ho?',
            'tumhara budget kitna hai?',
          ]
        : [
            'what are you looking for in a flatmate btw?',
            'when are you planning to move?',
            'which area are you looking at?',
            'what’s your budget like?',
            'what do you usually do on weekends?',
            'do you work from home or go to the office?',
            'are you more of a cook at home person or order in?',
            'any hobbies? I’m always looking for people to try new places with',
          ];
    lines.push(fresh((topical ?? general).map(g)));
  }

  // Step 7: add small texting habits and return the lines plus the topics we answered.
  return { lines: humanize(lines, rand), intents: chosen.map((i) => i.id) };
}

/** Current hour in India (UTC plus 5:30), for "what are you doing" answers. */
export function istHour(now = new Date()): number {
  return new Date(now.getTime() + 330 * 60_000).getUTCHours();
}
