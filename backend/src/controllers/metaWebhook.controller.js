import { query } from '../config/db.js';

/**
 * Webhook oficial de Meta (WhatsApp Business Platform) para GastroRed.
 * Recibe transiciones de estado (sent/delivered/read/failed) de los
 * templates de pedido. El flujo de estados del pedido lo maneja el
 * restaurante desde el panel admin (no el cliente por WhatsApp), así que
 * este webhook es de trazabilidad/costos — no dispara lógica de negocio.
 */

export const verifyWebhook = (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN;

  if (mode === 'subscribe' && expected && token === expected) {
    console.log('[MetaWebhook] Verificación de challenge exitosa.');
    res.status(200).send(challenge);
    return;
  }

  console.warn('[MetaWebhook] Verificación de challenge rechazada.', { mode, tokenMatch: token === expected });
  res.sendStatus(403);
};

export const receiveWebhookEvent = async (req, res) => {
  res.sendStatus(200);

  try {
    const entries = req.body?.entry ?? [];
    for (const entry of entries) {
      for (const change of entry.changes ?? []) {
        const value = change.value ?? {};
        for (const s of value.statuses ?? []) {
          await recordStatusEvent(s);
        }
        for (const m of value.messages ?? []) {
          const body = m.text?.body ?? `(${m.type})`;
          console.log(`[MetaWebhook] Mensaje entrante de ${m.from}: ${body}`);
          await recordIncomingMessage(m, value.contacts?.[0]?.profile?.name);
        }
      }
    }
  } catch (err) {
    console.error('[MetaWebhook] Error procesando evento:', err.message);
  }
};

/**
 * Persiste un mensaje entrante para el inbox centralizado de ops-dashboard.
 * El tenant no viene en el payload de Meta (el número es único para todo
 * GastroRed) — se infiere por el último pedido conocido de ese teléfono,
 * best-effort: si no hay match, queda sin tenant y el inbox lo muestra igual
 * pero sin poder filtrarlo por comercio.
 */
async function recordIncomingMessage(m, contactName) {
  try {
    const tenantRes = await query(
      `SELECT s.tenant_id FROM orders o
       JOIN stores s ON s.id = o.store_id
       WHERE o.customer_phone = $1
       ORDER BY o.created_at DESC LIMIT 1`,
      [m.from]
    );
    const tenantId = tenantRes.rows[0]?.tenant_id ?? null;

    await query(
      `INSERT INTO whatsapp_messages
        (tenant_id, direction, contact_phone, contact_name, body, message_type, wamid, status)
       VALUES ($1,'IN',$2,$3,$4,$5,$6,'received')`,
      [tenantId, m.from, contactName ?? null, m.text?.body ?? null, m.type ?? 'text', m.id ?? null]
    );
  } catch (err) {
    console.error('[MetaWebhook] Error guardando mensaje entrante:', err.message);
  }
}

async function recordStatusEvent(s) {
  const validStatuses = ['sent', 'delivered', 'read', 'failed'];
  if (!validStatuses.includes(s.status)) return;

  const error = s.errors?.[0];
  try {
    await query(
      `INSERT INTO whatsapp_events
        (wamid, recipient_phone, status, pricing_category, billable, error_code, error_message, meta_timestamp)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (wamid, status) DO NOTHING`,
      [
        s.id, s.recipient_id, s.status,
        s.pricing?.category ?? null, s.pricing?.billable ?? null,
        error ? String(error.code) : null, error?.message ?? error?.title ?? null,
        new Date(Number(s.timestamp) * 1000),
      ]
    );
  } catch (err) {
    console.error('[MetaWebhook] Error guardando evento:', err.message);
  }
}
