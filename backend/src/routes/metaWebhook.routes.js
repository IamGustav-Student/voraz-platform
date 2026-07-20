import { Router } from 'express';
import { verifyWebhook, receiveWebhookEvent } from '../controllers/metaWebhook.controller.js';

const router = Router();

router.get('/', verifyWebhook);
router.post('/', receiveWebhookEvent);

export default router;
