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
import {
  listAllStores,
  createTenant,
  updateStoreData,
  deleteTenant,
} from '../controllers/superadmin.controller.js';

const router = Router();

router.use(requireInternalKey);

router.get('/metrics', getInternalMetrics);
router.get('/whatsapp/conversations', getWhatsappConversations);
router.get('/whatsapp/conversations/:phone/messages', getWhatsappConversationMessages);
router.post('/whatsapp/conversations/:phone/reply', replyToWhatsappConversation);
router.post('/whatsapp/send-template', sendWhatsappTemplate);
router.get('/subscribers', getSubscribers);
router.post('/coupons', createCoupon);

/**
 * CRUD de tenants para el panel unificado de ops-dashboard — reusa la misma
 * lógica de negocio que /superadmin/stores (creación con catálogo base,
 * protección del tenant maestro "voraz" en el delete), solo que autenticado
 * con X-Internal-Key en vez del JWT de superadmin, para acceso
 * backend-to-backend sin sesión de usuario. :id es el subdomain, no un uuid.
 * DELETE acá es hard delete en cascada (igual que en /superadmin/stores).
 */
router.get('/tenants', listAllStores);
router.post('/tenants', createTenant);
router.put('/tenants/:id', updateStoreData);
router.delete('/tenants/:id', deleteTenant);

export default router;
