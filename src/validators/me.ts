// Zod schemas for the /me routes: profile, lifestyle, deal-breakers, photo uploads and filters.

import { z } from 'zod';
import { normalizeCity } from '../lib/cities.js';
import { normGender } from '../lib/gender.js';

// Accept both the frontend form ("have-flat") and the backend enum form ("HAS_FLAT") of mode,
// and always turn it into the enum form.
const mode = z
  .union([z.enum(['HAS_FLAT', 'NEEDS_FLAT']), z.enum(['have-flat', 'need-flat'])])
  .transform((v) => (v === 'have-flat' ? 'HAS_FLAT' : v === 'need-flat' ? 'NEEDS_FLAT' : v));

/** Body for saving the basic profile. Gender is normalized and budgetMax must not be below budgetMin. */
export const profileSchema = z
  .object({
    name: z.string().min(2).max(80),
    gender: z.string().min(1).transform(normGender),
    dob: z.string().datetime().or(z.string().min(4)),
    // "bengaluru" and "Bangalore" are the same city, so names are stored one way.
    city: z.string().min(2).max(80).transform(normalizeCity),
    bio: z.string().max(400).default(''),
    budgetMin: z.number().int().positive(),
    budgetMax: z.number().int().positive(),
    moveInDate: z.string().min(4),
    occupation: z.string().min(1),
    mode: mode,
    photos: z.array(z.string()).max(6).default([]),
  })
  .refine((d) => d.budgetMax >= d.budgetMin, { message: 'budgetMax must be >= budgetMin' });

/** Body for saving lifestyle answers. Sleep and wake times are minutes after midnight. */
export const lifestyleSchema = z.object({
  sleepTime: z.number().int().min(0).max(1440),
  wakeTime: z.number().int().min(0).max(1440),
  cleanliness: z.number().int().min(1).max(5),
  smoking: z.boolean(),
  drinking: z.boolean(),
  pets: z.boolean(),
  diet: z.string().min(1),
  guestsLevel: z.number().int().min(1).max(5),
  noiseLevel: z.number().int().min(1).max(5),
  cooking: z
    .union([z.boolean(), z.string().min(1)])
    .transform((value) =>
      typeof value === 'boolean'
        ? value
        : !['rarely', 'never', 'no', 'false'].includes(value.trim().toLowerCase()),
    ), // The database stores cooking as a boolean, but older clients send words like "rarely".
});

/** Body for saving deal-breakers: a list of key and value pairs, at most 20. */
export const dealBreakersSchema = z
  .array(z.object({ key: z.string().min(1), value: z.string().min(1) }))
  .max(20);

/** Body for asking for a photo upload URL. Files can be up to 5 MB. */
export const uploadUrlSchema = z.object({
  fileType: z.string().min(3),
  fileSize: z
    .number()
    .int()
    .positive()
    .max(5 * 1024 * 1024),
  purpose: z.enum(['profile', 'selfie', 'listing']),
});

/**
 * Choices from the discover filter drawer. Every field is optional.
 * A missing field means the default: my city, any budget and no extra deal-breaker.
 */
export const filtersSchema = z.object({
  city: z.string().min(2).max(80).transform(normalizeCity).optional(), // a city name or 'ALL'
  budget: z.enum(['ANY', '10-20', '20-35', '35+']).optional(),
  dealBreaker: z.enum(['NONE', 'NO_SMOKING', 'NO_PETS', 'NO_PARTIES']).optional(),
});
/** The saved filter choices, as a TypeScript type. */
export type Filters = z.infer<typeof filtersSchema>;
