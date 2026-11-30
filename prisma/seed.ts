// Database seed script. It fills a fresh database with an admin, the demo account,
// 50 sample users with profiles and lifestyles, a few room listings, demo matches with
// messages, and pending selfie checks. It uses upserts and counts, so running it twice is safe.
import {
  PrismaClient,
  Plan,
  Role,
  Mode,
  VerificationType,
  VerificationStatus,
  SwipeAction,
} from '@prisma/client';

const prisma = new PrismaClient();

/** Cities the sample users are spread across. */
const CITIES = ['Gurugram', 'Bangalore', 'Pune'];
/** First names used for sample users. Kept in two lists so each name gets a matching gender. */
const MALE_NAMES = [
  'Aarav',
  'Ishaan',
  'Vivaan',
  'Reyansh',
  'Krishna',
  'Ayaan',
  'Kabir',
  'Arjun',
  'Dev',
  'Rudra',
  'Yash',
  'Vihaan',
  'Aarush',
  'Shaurya',
  'Veer',
  'Dhruv',
  'Aditya',
  'Sahil',
  'Rohan',
  'Amit',
  'Rahul',
  'Karan',
  'Siddharth',
  'Nikhil',
  'Harsh',
];
const FEMALE_NAMES = [
  'Diya',
  'Anaya',
  'Myra',
  'Aarohi',
  'Saanvi',
  'Kiara',
  'Rhea',
  'Isha',
  'Zoya',
  'Pari',
  'Tara',
  'Siya',
  'Meera',
  'Ira',
  'Avni',
  'Riya',
  'Kavya',
  'Nisha',
  'Priya',
  'Sneha',
  'Neha',
  'Pooja',
  'Aisha',
  'Tanya',
  'Mira',
];
const FIRST = [...MALE_NAMES, ...FEMALE_NAMES];
// Returns the gender that fits a first name from the lists above.
function genderForName(name: string): 'male' | 'female' {
  if (MALE_NAMES.includes(name)) return 'male';
  return 'female';
}
/** Last names for sample users. */
const LAST = [
  'Mehta',
  'Shah',
  'Kapoor',
  'Verma',
  'Iyer',
  'Nair',
  'Reddy',
  'Rao',
  'Khanna',
  'Malhotra',
  'Patel',
  'Joshi',
  'Gupta',
  'Bhat',
  'Sinha',
  'Agarwal',
  'Singh',
  'Chopra',
  'Bansal',
  'Kulkarni',
];
/** Jobs shown on sample profiles. */
const OCCUPATIONS = [
  'Engineer',
  'Designer',
  'Analyst',
  'Doctor',
  'Teacher',
  'PM',
  'Founder',
  'Writer',
  'Consultant',
];
/** Neighbourhoods per city, used for listing titles and locality. */
const LOCALITIES: Record<string, string[]> = {
  Gurugram: ['Sector 56', 'Sushant Lok', 'DLF Phase 2', 'Golf Course Rd', 'Sector 29'],
  Bangalore: ['Indiranagar', 'Koramangala', 'HSR Layout', 'Whitefield', 'Jayanagar'],
  Pune: ['Koregaon Park', 'Baner', 'Viman Nagar', 'Kothrud', 'Aundh'],
};

/** Stock room photos used for listings. These show rooms only, never people. */
const ROOM_PHOTOS = [
  'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?w=800&q=80',
  'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=800&q=80',
  'https://images.unsplash.com/photo-1631679706909-1844bbd07221?w=800&q=80',
  'https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?w=800&q=80',
  'https://images.unsplash.com/photo-1554995207-c18c203602cb?w=800&q=80',
  'https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=800&q=80',
  'https://images.unsplash.com/photo-1536376072261-38c75010e6c9?w=800&q=80',
  'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?w=800&q=80',
  'https://images.unsplash.com/photo-1598928506311-c55ded91a20c?w=800&q=80',
  'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=800&q=80',
  'https://images.unsplash.com/photo-1560448204-603b3fc33ddc?w=800&q=80',
  'https://images.unsplash.com/photo-1605114058420-02be852b9636?w=800&q=80',
  'https://images.unsplash.com/photo-1484154218962-a197022b5858?w=800&q=80',
  'https://images.unsplash.com/photo-1631889993959-41b4e9c6e3c5?w=800&q=80',
  'https://images.unsplash.com/photo-1600121848594-d8644e57abab?w=800&q=80',
];

// A tiny seeded random number generator (a linear congruential generator). Using a
// fixed seed means every run creates the same sample data.
let seedRng = 1;
function rng() {
  seedRng = (seedRng * 1664525 + 1013904223) % 2 ** 32;
  return seedRng / 2 ** 32;
}
// Picks a random item from a list.
function pick<T>(arr: T[]): T {
  return arr[Math.floor(rng() * arr.length)]!;
}
// Random whole number from a to b, both included.
function rand(a: number, b: number): number {
  return a + Math.floor(rng() * (b - a + 1));
}
// Builds a UTC date from year, month (1 to 12) and day.
function iso(y: number, m: number, d: number): Date {
  return new Date(Date.UTC(y, m - 1, d));
}

// Returns `count` photos from ROOM_PHOTOS, starting at a position based on the seed.
function roomPhotos(seed: number, count = 2): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(ROOM_PHOTOS[(seed + i) % ROOM_PHOTOS.length]!);
  }
  return out;
}

/**
 * Creates or updates a user by phone number. Any field not given in `patch` gets a
 * random value (name, gender, date of birth) or a default (USER role, FREE plan).
 */
async function upsertUser(phone: string, patch: any = {}) {
  const first = patch.name ? patch.name.split(' ')[0] : pick(FIRST);
  const name = patch.name ?? `${first} ${pick(LAST)}`;
  const gender = patch.gender ?? genderForName(first);
  const dob = patch.dob ?? iso(1998 + rand(-3, 6), rand(1, 12), rand(1, 28));
  const role: Role = patch.role ?? Role.USER;
  const plan: Plan = patch.plan ?? Plan.FREE;
  return prisma.user.upsert({
    where: { phone },
    update: { name, gender, dob, role, plan },
    create: { phone, name, gender, dob, role, plan },
  });
}

/** Creates a profile for the user with a random budget, move-in date and job, if one does not exist yet. */
async function profile(userId: string, gender: string, city: string, mode: Mode, seed: number) {
  const bmin = rand(10, 18) * 1000;
  const bmax = bmin + rand(4, 12) * 1000;
  return prisma.profile.upsert({
    where: { userId },
    update: { photos: [] },
    create: {
      userId,
      bio: `Hi, I'm looking for a clean, respectful flatmate in ${city}. I enjoy ${pick(['books', 'music', 'running', 'coding', 'cooking', 'hiking'])} and keep common areas tidy.`,
      city,
      budgetMin: bmin,
      budgetMax: bmax,
      moveInDate: iso(2026, 12, rand(1, 28)),
      occupation: pick(OCCUPATIONS),
      mode,
      photos: [], // No stock faces. The frontend shows a cute avatar until the user uploads a photo.
    },
  });
}

/** Creates random lifestyle answers (sleep, cleanliness, habits) used by the match score. */
async function lifestyle(userId: string) {
  return prisma.lifestyle.upsert({
    where: { userId },
    update: {},
    create: {
      userId,
      sleepTime: (rand(21, 25) * 60) % (24 * 60),
      wakeTime: rand(5, 9) * 60,
      cleanliness: rand(3, 5),
      smoking: rng() > 0.7,
      drinking: rng() > 0.4,
      pets: rng() > 0.7,
      diet: pick(['veg', 'nonveg', 'egg']),
      guestsLevel: rand(1, 5),
      noiseLevel: rand(1, 5),
      cooking: rng() > 0.3,
    },
  });
}

/** Creates one room listing in the given city with random rent, bills and amenities. */
async function listing(ownerId: string, city: string, seed: number) {
  const loc = pick(LOCALITIES[city] ?? ['Center']);
  const rent = rand(14, 32) * 1000;
  return prisma.listing.create({
    data: {
      ownerId,
      title: `${pick(['Sunny', 'Cozy', 'Spacious', 'Quiet', 'Modern'])} room near ${loc}`,
      city,
      locality: loc,
      rent,
      deposit: rent * 2,
      bills: rand(1500, 3500),
      description: `A well-maintained room in a ${rand(2, 4)}BHK flat with existing flatmates. Metro, groceries, and cafes within 10 min walk.`,
      photos: roomPhotos(seed),
      amenities: pick([
        ['Wifi', 'AC', 'Washing machine'],
        ['Wifi', 'Parking', 'Gym'],
        ['Wifi', 'Balcony', 'AC', 'Pet-friendly'],
      ]),
      availableFrom: iso(2026, 12, rand(1, 28)),
      verified: rng() > 0.3,
    },
  });
}

// Short random string, used to make unique file names.
function randomSeed() {
  return Math.floor(rng() * 1e9).toString(36);
}

/** Runs the whole seed in order. */
async function main() {
  console.log('🌱 Seeding...');

  // Step 1: the admin account.

  const admin = await upsertUser('+911000000001', {
    name: 'Admin',
    role: Role.ADMIN,
    plan: Plan.VERIFIED,
    gender: 'female',
  });
  await profile(admin.id, 'female', 'Gurugram', Mode.HAS_FLAT, 0);
  await lifestyle(admin.id);

  // Step 2: the demo account people log in with (DEMO_PHONE).
  const demoPhone = process.env.DEMO_PHONE ?? '+919999999999';
  const demo = await upsertUser(demoPhone, { name: 'Aarav Mehta', plan: Plan.VERIFIED, gender: 'male' });
  await profile(demo.id, 'male', 'Gurugram', Mode.NEEDS_FLAT, 1);
  await lifestyle(demo.id);

  // Step 3: 50 sample users across the cities, half with a flat and half looking for one.
  const users = [];
  for (let i = 0; i < 50; i++) {
    const phone = `+9199${String(10000000 + i).padStart(8, '0')}`;
    const city = CITIES[i % CITIES.length]!;
    const u = await upsertUser(phone);
    await profile(u.id, u.gender, city, i % 2 === 0 ? Mode.HAS_FLAT : Mode.NEEDS_FLAT, i + 2);
    await lifestyle(u.id);
    users.push(u);
  }

  // Step 4: make sure there are at least 12 listings. If there are already enough,
  // just refresh their photos.
  const existingListings = await prisma.listing.count();
  if (existingListings < 12) {
    const needed = 12 - existingListings;
    for (let i = 0; i < needed; i++) {
      const owner = users[i % users.length]!;
      const city = CITIES[i % CITIES.length]!;
      await listing(owner.id, city, i);
    }
  } else {
    const all = await prisma.listing.findMany({ select: { id: true } });
    for (let i = 0; i < all.length; i++) {
      await prisma.listing.update({ where: { id: all[i]!.id }, data: { photos: roomPhotos(i) } });
    }
  }

  // Step 5: match the demo account with the first five users. Each match gets likes in
  // both directions and, the first time only, a short starter chat.
  const demoAndFirstFive = [demo, ...users.slice(0, 5)];
  for (let i = 1; i <= 5; i++) {
    const other = demoAndFirstFive[i]!;
    const [a, b] = [demo.id, other.id].sort();
    const matchRec = await prisma.match.upsert({
      where: { userA_userB: { userA: a!, userB: b! } },
      update: {},
      create: { userA: a!, userB: b!, score: 70 + i * 4 },
    });
    await prisma.swipe.upsert({
      where: { fromUser_toUser: { fromUser: demo.id, toUser: other.id } },
      update: {},
      create: { fromUser: demo.id, toUser: other.id, action: SwipeAction.LIKE },
    });
    await prisma.swipe.upsert({
      where: { fromUser_toUser: { fromUser: other.id, toUser: demo.id } },
      update: {},
      create: { fromUser: other.id, toUser: demo.id, action: SwipeAction.LIKE },
    });
    const existingMessages = await prisma.message.count({ where: { matchId: matchRec.id } });
    if (existingMessages === 0) {
      await prisma.message.create({
        data: {
          matchId: matchRec.id,
          senderId: other.id,
          text: 'Hey! Saw we matched. Are you still looking?',
        },
      });
      await prisma.message.create({
        data: { matchId: matchRec.id, senderId: demo.id, text: 'Yes! When can we chat?' },
      });
      await prisma.message.create({
        data: { matchId: matchRec.id, senderId: other.id, text: 'How about this weekend over coffee?' },
      });
    }
  }

  // Step 6: two pending selfie checks so the admin review queue is not empty.
  for (let i = 0; i < 2; i++) {
    const u = users[i]!;
    const existing = await prisma.verification.findFirst({
      where: { userId: u.id, type: VerificationType.SELFIE },
    });
    if (!existing) {
      await prisma.verification.create({
        data: {
          userId: u.id,
          type: VerificationType.SELFIE,
          status: VerificationStatus.PENDING,
          path: `selfies/${u.id}/${randomSeed()}.jpg`,
        },
      });
    }
  }

  console.log('✅ Seed complete');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
