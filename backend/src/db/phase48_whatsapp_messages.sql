-- FASE 48: Contenido de mensajes de WhatsApp (Meta) — hasta ahora solo se
-- guardaban eventos de estado (whatsapp_events), nunca el texto. Esta tabla
-- soporta el inbox centralizado en ops-dashboard: conversación completa por
-- número de contacto, entrante y saliente.

CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id SERIAL PRIMARY KEY,
  tenant_id VARCHAR(100) REFERENCES tenants(id),
  direction VARCHAR(3) NOT NULL CHECK (direction IN ('IN', 'OUT')),
  contact_phone VARCHAR(30) NOT NULL,
  contact_name VARCHAR(200),
  body TEXT,
  message_type VARCHAR(30) DEFAULT 'text',
  wamid VARCHAR(200),
  status VARCHAR(20) DEFAULT 'sent',
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_phone ON whatsapp_messages(contact_phone, created_at);
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_tenant ON whatsapp_messages(tenant_id, created_at);
