-- FASE 47: Eventos de WhatsApp (Meta) — estados de entrega de los mensajes
-- de pedido, para trazabilidad y contabilidad de costos (mismo patrón que
-- ya usa Vitta Red).

CREATE TABLE IF NOT EXISTS whatsapp_events (
  id SERIAL PRIMARY KEY,
  wamid VARCHAR(200) NOT NULL,
  recipient_phone VARCHAR(30) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('sent', 'delivered', 'read', 'failed')),
  pricing_category VARCHAR(30),
  billable BOOLEAN,
  error_code VARCHAR(20),
  error_message TEXT,
  meta_timestamp TIMESTAMP NOT NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (wamid, status)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_events_timestamp ON whatsapp_events(meta_timestamp);
