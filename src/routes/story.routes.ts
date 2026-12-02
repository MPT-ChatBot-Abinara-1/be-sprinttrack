import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth.js';
import { createStory, getStories, getStoryById } from '../controllers/story.controller.js';

const router = Router();

router.use(authenticate);

router.get('/', getStories);
router.get('/:id', getStoryById);
router.post('/', requireRole('GM', 'STAFF_AHLI'), createStory);

export default router;
