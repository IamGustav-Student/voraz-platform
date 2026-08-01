import { Router } from 'express';
import {
  requireInternalKey,
  getInternalMetrics,
  getWhatsappConversations,
  getWhatsappConversationMessages,
  replyToWhatsappConversation,
  getSubscribers,
  createCoupon,
  sendWhatsappTemplate,
} from '../controllers/internal.controller.js';

const router = Router();

router.use(requireInternalKey);

router.get('/metrics', getInternalMetrics);
router.get('/whatsapp/conversations', getWhatsappConversations);
router.get('/whatsapp/conversations/:phone/messages', getWhatsappConversationMessages);
router.post('/whatsapp/conversations/:phone/reply', replyToWhatsappConversation);
router.post('/whatsapp/send-template', sendWhatsappTemplate);
router.get('/subscribers', getSubscribers);
router.post('/coupons', createCoupon);

export default router;
