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
listingsRouter.get('/', listListings); // Anyone can browse listings, even without logging in.
listingsRouter.get('/:id', getListing);
listingsRouter.post('/', requireAuth, validate(listingCreateSchema), createListing);
listingsRouter.put('/:id', requireAuth, validate(listingUpdateSchema), updateListing);
listingsRouter.delete('/:id', requireAuth, deleteListing);
