// Routes for flat listings.

import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import { listingCreateSchema, listingUpdateSchema } from '../validators/listings.js';
import {
  listListings,
  getListing,
  createListing,
  updateListing,
  deleteListing,
} from '../controllers/listings.js';

/** Route list. Reading is public. Creating, editing and deleting need a logged-in user. */
export const listingsRouter = Router();
// Every listing route needs a logged-in user, including browsing. No data is served to anonymous callers.
listingsRouter.use(requireAuth);
listingsRouter.get('/', listListings);
listingsRouter.get('/:id', getListing);
listingsRouter.post('/', validate(listingCreateSchema), createListing);
listingsRouter.put('/:id', validate(listingUpdateSchema), updateListing);
listingsRouter.delete('/:id', deleteListing);
