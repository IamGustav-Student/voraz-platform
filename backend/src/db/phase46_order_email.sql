-- FASE 46: Email del cliente en el pedido, para notificaciones de estado.
-- Opcional (el checkout no lo exige, solo lo pide) — hoy el único dato de
-- contacto obligatorio es el teléfono.

ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_email VARCHAR(150);
