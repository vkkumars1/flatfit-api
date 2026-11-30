// Zod schema for swipes.

import { z } from 'zod';
/** Body for a swipe. The action can be upper or lower case and is always turned into upper case. */
export const swipeSchema = z.object({
  toUserId: z.string().min(1),
  action: z
    .union([z.enum(['LIKE', 'PASS', 'SUPER']), z.enum(['like', 'pass', 'super'])])
    .transform((v) => v.toUpperCase() as 'LIKE' | 'PASS' | 'SUPER'),
});
