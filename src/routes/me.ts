// Routes for the logged-in user's own data: profile, lifestyle, deal-breakers, photos and filters.

import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import {
  profileSchema,
  lifestyleSchema,
  dealBreakersSchema,
  uploadUrlSchema,
  filtersSchema,
} from '../validators/me.js';
import {
  getMe,
  putProfile,
  putLifestyle,
  putDealBreakers,
  postUploadUrl,
  putFilters,
  postResendVerify,
  deleteMe,
} from '../controllers/me.js';

/** Route list. All routes below need a logged-in user. */
export const meRouter = Router();
meRouter.use(requireAuth);
meRouter.get('/', getMe);
meRouter.put('/profile', validate(profileSchema), putProfile);
meRouter.put('/lifestyle', validate(lifestyleSchema), putLifestyle);
meRouter.put('/deal-breakers', validate(dealBreakersSchema), putDealBreakers);
meRouter.post('/photos/upload-url', validate(uploadUrlSchema), postUploadUrl);
meRouter.put('/filters', validate(filtersSchema), putFilters);
meRouter.post('/verify-email', postResendVerify);
meRouter.delete('/', deleteMe);
