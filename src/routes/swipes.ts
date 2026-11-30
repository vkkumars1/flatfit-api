// Route for swiping on another user.

import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import { swipeSchema } from '../validators/swipes.js';
import { postSwipe } from '../controllers/swipes.js';

/** Route list. All routes below need a logged-in user. */
export const swipesRouter = Router();
swipesRouter.use(requireAuth);
swipesRouter.post('/', validate(swipeSchema), postSwipe);
