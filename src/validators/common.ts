// Zod schemas that more than one route can reuse.

import { z } from 'zod';
/** Shared query params for paged lists: a cursor plus optional city, price and verified filters. */
export const cursorQuery = z.object({
  cursor: z.string().optional(),
  city: z.string().optional(),
  min: z.coerce.number().int().optional(),
  max: z.coerce.number().int().optional(),
  verified: z.coerce.boolean().optional(),
});
/** Route params that hold a single :id. */
export const idParam = z.object({ id: z.string().min(1) });
