// Zod schemas for reporting and blocking users.

import { z } from 'zod';
/** Body for reporting another user. */
export const reportSchema = z.object({
  targetUserId: z.string().min(1),
  reason: z.string().min(2).max(200),
  details: z.string().max(1000).optional(),
});
/** Body for blocking another user. */
export const blockSchema = z.object({ targetUserId: z.string().min(1) });
