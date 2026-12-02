import { Router } from 'express';
import { login, me, register } from '../controllers/auth.controller.js';
import { authenticate, requireRole } from '../middleware/auth.js';

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.get('/me', authenticate, requireRole('GM', 'STAFF_AHLI', 'STAFF'), me);

export default router;
