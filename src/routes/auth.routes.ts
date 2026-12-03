import { Router, type RequestHandler } from 'express';
import { login, me, register } from '../controllers/auth.controller.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import { loginRateLimiter } from '../middleware/rateLimit.js';

export function createAuthRouter(loginLimiter: RequestHandler = loginRateLimiter) {
  const router = Router();

  router.post('/register', register);
  router.post('/login', loginLimiter, login);
  router.get('/me', authenticate, requireRole('GM', 'STAFF_AHLI', 'STAFF'), me);

  return router;
}

export default createAuthRouter();
