-- FASE 49: Cupones de descuento de ProgramadorGS hacia los dueños de
-- negocio (no confundir con `promos`, que son descuentos del restaurante a
-- SUS comensales). Se usan en el checkout de suscripción/renovación.

CREATE TABLE IF NOT EXISTS platform_coupons (
  id SERIAL PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  discount_percent INTEGER NOT NULL CHECK (discount_percent > 0 AND discount_percent <= 100),
  max_uses INTEGER, -- NULL = ilimitado
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMP,
  is_active BOOLEAN NOT NULL DEFAULT true,
  -- Restringe el cupón a UN tenant puntual (ej: aniversario) — NULL = general.
  tenant_id VARCHAR(50) REFERENCES tenants(id),
  created_at TIMESTAMP DEFAULT NOW()
);

ALTER TABLE subscription_payments ADD COLUMN IF NOT EXISTS coupon_code VARCHAR(50);
