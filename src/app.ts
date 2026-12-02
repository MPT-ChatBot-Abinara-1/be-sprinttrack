import type { Request } from 'express';
import express from 'express';
import cors from 'cors';
import authRoutes from './routes/auth.routes.js';
import botRoutes from './routes/bot.routes.js';
import healthRoutes from './routes/health.routes.js';
import integrationRoutes from './routes/integration.routes.js';
import sprintRoutes from './routes/sprint.routes.js';
import storyRoutes from './routes/story.routes.js';
import taskRoutes from './routes/task.routes.js';

export const app = express();

app.use(cors());
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);

app.use('/health', healthRoutes);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/bot', botRoutes);
app.use('/api/v1/integrations', integrationRoutes);
app.use('/api/v1/sprints', sprintRoutes);
app.use('/api/v1/stories', storyRoutes);
app.use('/api/v1/tasks', taskRoutes);
