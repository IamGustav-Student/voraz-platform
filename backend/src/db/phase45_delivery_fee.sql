-- FASE 45: Costo de envío configurable por comercio
-- Antes el envío no se cobraba nunca, sin importar order_type='delivery'.
-- Tarifa plana por tenant (con umbral opcional de envío gratis) — el modo
-- más simple que soporta Fudo, el comparable de referencia en Argentina.

ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS delivery_fee NUMERIC(10,2) DEFAULT 0;
ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS free_delivery_min NUMERIC(10,2);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_cost NUMERIC(10,2) DEFAULT 0;
