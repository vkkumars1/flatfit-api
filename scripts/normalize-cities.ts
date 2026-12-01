// One-off clean up: rewrites saved city names to their official spelling ("bengaluru" to "Bangalore"),
// in profiles and in saved filters, so old accounts match new ones. Safe to run more than once.
// Run with: npx tsx scripts/normalize-cities.ts

import { prisma } from '../src/lib/prisma.js';
import { normalizeCity } from '../src/lib/cities.js';

const profiles = await prisma.profile.findMany({ select: { userId: true, city: true, filters: true } });
let changed = 0;
for (const p of profiles) {
  const city = p.city ? normalizeCity(p.city) : p.city;
  const filters = (p.filters ?? {}) as { city?: string };
  const filterCity = filters.city ? normalizeCity(filters.city) : filters.city;
  if (city === p.city && filterCity === filters.city) continue;
  await prisma.profile.update({ where: { userId: p.userId }, data: { city, filters: { ...filters, city: filterCity } } });
  changed++;
}
console.log(`Checked ${profiles.length} profiles, fixed ${changed}.`);
await prisma.$disconnect();
