// Routes for swiping on another user and answering live match requests.

import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { validate } from '../middleware/validate.js';
import { swipeSchema, likeResponseSchema } from '../validators/swipes.js';
import { postSwipe, respondToLike, getLikeRequests } from '../controllers/swipes.js';

/** Route list. All routes below need a logged-in user. */
export const swipesRouter = Router();
swipesRouter.use(requireAuth);
swipesRouter.post('/', validate(swipeSchema), postSwipe);
// Accept or decline a live match request from someone who liked or boosted me.
swipesRouter.post('/respond', validate(likeResponseSchema), respondToLike);
// Match requests still waiting for my answer, shown as a stack when the app opens.
swipesRouter.get('/requests', getLikeRequests);
