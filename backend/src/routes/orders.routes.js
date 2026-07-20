import { Router } from 'express';
import { createOrder, getOrderById, updateOrderStatus } from '../controllers/orders.controller.js';
import { adminMiddleware } from '../middleware/auth.middleware.js';

const router = Router();

router.post('/', createOrder);
// Público — el cliente consulta su propio pedido con el teléfono que usó al
// pedir (getOrderById lo valida). Antes bastaba con adivinar un ID
// secuencial para ver nombre/teléfono/dirección de cualquier pedido.
router.get('/:id', getOrderById);
// El panel admin nunca llama esta ruta (usa /api/admin/orders/:id/status,
// con adminMiddleware) — este duplicado estaba sin ninguna autenticación:
// cualquiera podía marcar un pedido ajeno como 'delivered' (acreditando
// puntos) o cancelarlo con solo conocer el ID.
router.patch('/:id/status', adminMiddleware, updateOrderStatus);

export default router;
