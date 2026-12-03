import type { NextFunction, Request, RequestHandler, Response } from 'express';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { createApiRateLimiter, createLoginRateLimiter } from './middleware/rateLimit.js';
import { createAuthRouter } from './routes/auth.routes.js';
import botRoutes from './routes/bot.routes.js';
import healthRoutes from './routes/health.routes.js';
import integrationRoutes from './routes/integration.routes.js';
import sprintRoutes from './routes/sprint.routes.js';
import storyRoutes from './routes/story.routes.js';
import taskRoutes from './routes/task.routes.js';

export interface CreateAppOptions {
  apiRateLimiter?: RequestHandler;
  loginRateLimiter?: RequestHandler;
}

export function createApp(options: CreateAppOptions = {}) {
  const instance = express();
  const generalLimiter = options.apiRateLimiter ?? createApiRateLimiter();
  const loginLimiter = options.loginRateLimiter ?? createLoginRateLimiter();

  instance.disable('x-powered-by');
  if (config.trustProxy !== false) {
    instance.set('trust proxy', config.trustProxy);
  }

  instance.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  instance.use(cors({ origin: config.clientOrigin || true }));
  instance.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  instance.use('/health', healthRoutes);

  instance.use('/api/v1', generalLimiter);
  instance.use('/api/v1/auth', createAuthRouter(loginLimiter));
  instance.use('/api/v1/bot', botRoutes);
  instance.use('/api/v1/integrations', integrationRoutes);
  instance.use('/api/v1/sprints', sprintRoutes);
  instance.use('/api/v1/stories', storyRoutes);
  instance.use('/api/v1/tasks', taskRoutes);

  instance.use((_req, res) => {
    return res.status(404).json({ message: 'Endpoint tidak ditemukan' });
  });

  instance.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ message: 'Format payload JSON tidak valid' });
    }
    const status =
      typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
        ? err.status
        : 500;
    if (status === 413) {
      return res.status(413).json({ message: 'Ukuran payload melebihi batas maksimum (1MB)' });
    }
    console.error('Unhandled express error:', err);
    return res.status(500).json({ message: 'Terjadi kesalahan pada server' });
  });

  return instance;
}

export const app = createApp();
