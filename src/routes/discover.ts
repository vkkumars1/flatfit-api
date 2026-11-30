// Route for the discover deck of possible flatmates.

import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { getDiscover } from '../controllers/discover.js';

/** Route list. All routes below need a logged-in user. */
export const discoverRouter = Router();
discoverRouter.use(requireAuth);
discoverRouter.get('/', getDiscover);
