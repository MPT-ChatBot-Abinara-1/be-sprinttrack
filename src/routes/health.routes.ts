import { Router } from 'express';
import { prisma } from '../prisma.js';

const router = Router();
const DB_TIMEOUT_MS = 3000;

router.get('/', async (_req, res) => {
  const timestamp = new Date().toISOString();
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Database timeout')), DB_TIMEOUT_MS),
      ),
    ]);
    return res.status(200).json({ status: 'ok', database: 'connected', timestamp });
  } catch (err) {
    return res.status(503).json({
      status: 'degraded',
      database: 'disconnected',
      error: err instanceof Error ? err.message : 'Koneksi database gagal',
      timestamp,
    });
  }
});

export default router;
