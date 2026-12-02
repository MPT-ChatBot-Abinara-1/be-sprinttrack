import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth.js';
import {
  getActiveSprint,
  getSprintBurndown,
  getSprintReport,
} from '../controllers/sprint.controller.js';

const router = Router();

router.use(authenticate, requireRole('GM', 'STAFF_AHLI', 'STAFF'));

router.get('/active', getActiveSprint);
router.get('/:id/burndown', getSprintBurndown);
router.get('/:id/report', getSprintReport);

export default router;
