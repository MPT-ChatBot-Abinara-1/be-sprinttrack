import { Router } from 'express';
import { handleGithubWebhook } from '../controllers/github.controller.js';

const router = Router();

router.post('/github/webhook', handleGithubWebhook);

export default router;
