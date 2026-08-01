import { Router } from 'express';
import {
  requireInternalKey,
  getInternalMetrics,
  getWhatsappConversations,
  getWhatsappConversationMessages,
  replyToWhatsappConversation,
  getSubscribers,
} from '../controllers/internal.controller.js';

const router = Router();

router.use(requireInternalKey);

router.get('/metrics', getInternalMetrics);
router.get('/whatsapp/conversations', getWhatsappConversations);
router.get('/whatsapp/conversations/:phone/messages', getWhatsappConversationMessages);
router.post('/whatsapp/conversations/:phone/reply', replyToWhatsappConversation);
router.get('/subscribers', getSubscribers);

export default router;
