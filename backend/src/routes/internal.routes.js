import { Router } from 'express';
import { getInternalMetrics } from '../controllers/internal.controller.js';

const router = Router();

router.get('/metrics', getInternalMetrics);

export default router;
