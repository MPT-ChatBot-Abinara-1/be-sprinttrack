import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth.js';
import {
  addTaskLog,
  createTask,
  getTaskById,
  getTasks,
  updateTaskStatus,
} from '../controllers/task.controller.js';

const router = Router();

router.use(authenticate);

router.get('/', getTasks);
router.post('/', requireRole('GM', 'STAFF_AHLI'), createTask);
router.get('/:id', getTaskById);
router.patch('/:id/status', requireRole('STAFF', 'STAFF_AHLI', 'GM'), updateTaskStatus);
router.post('/:id/logs', requireRole('STAFF', 'STAFF_AHLI', 'GM'), addTaskLog);

export default router;
