import { query } from '../config/db.js';

/**
 * Servicio para la API oficial de Meta (WhatsApp Business Platform).
 * Usa un número propio de GastroRed (no comparte identidad con Vitta Red,
 * aunque viva bajo el mismo WABA/App de Meta — cada número tiene su propio
 * nombre de negocio verificado).
 */
const GRAPH_API_URL = 'https://graph.facebook.com/v21.0';

async function getConfig() {
  const result = await query(
    `SELECT key, value FROM gastrored_config WHERE key IN ('meta_enabled', 'meta_access_token', 'meta_phone_id', 'meta_waba_id')`
  );
  const cfg = Object.fromEntries(result.rows.map((r) => [r.key, r.value]));
  if (cfg.meta_enabled !== 'true' || !cfg.meta_access_token || !cfg.meta_phone_id) {
    return null;
  }
  return {
    accessToken: cfg.meta_access_token,
    phoneId: cfg.meta_phone_id,
    wabaId: cfg.meta_waba_id,
  };
}

function formatPhoneNumber(phone) {
  return String(phone || '').replace(/\D/g, '');
}

/**
 * Registra un mensaje (entrante o saliente) en whatsapp_messages para el
 * inbox centralizado de ops-dashboard. Nunca tira — un fallo acá no debe
 * romper el envío/recepción real del mensaje.
 */
async function persistMessage({ tenantId, direction, contactPhone, contactName, body, messageType, wamid, status }) {
  try {
    await query(
      `INSERT INTO whatsapp_messages
        (tenant_id, direction, contact_phone, contact_name, body, message_type, wamid, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenantId ?? null, direction, contactPhone, contactName ?? null, body ?? null, messageType ?? 'text', wamid ?? null, status ?? 'sent']
    );
  } catch (err) {
    console.error('[MetaWhatsApp] Error guardando mensaje:', err.message);
  }
}

/**
 * Envía un mensaje de plantilla pre-aprobada. Devuelve el wamid o null si
 * falló (plantilla todavía PENDING, Meta no configurado, etc.) — los
 * llamadores no dependen de este canal para funcionar (el email ya cubre
 * al cliente), así que un fallo acá solo significa "no llegó el WhatsApp".
 */
export async function sendTemplateMessage(to, templateName, bodyParams = [], tenantId = null) {
  const config = await getConfig();
  if (!config) {
    console.warn('[MetaWhatsApp] Servicio no configurado o deshabilitado.');
    return null;
  }

  try {
    const response = await fetch(`${GRAPH_API_URL}/${config.phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: formatPhoneNumber(to),
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'es_AR' },
          components: [
            {
              type: 'body',
              parameters: bodyParams.map((p) => ({ type: 'text', text: String(p) })),
            },
          ],
        },
      }),
    });

    const data = await response.json();
    if (!response.ok) {
      console.error('[MetaWhatsApp Error]', JSON.stringify(data));
      return null;
    }
    const wamid = data?.messages?.[0]?.id ?? null;
    console.log(`[MetaWhatsApp] Enviado a ${to} con plantilla ${templateName} (wamid: ${wamid})`);

    persistMessage({
      tenantId,
      direction: 'OUT',
      contactPhone: formatPhoneNumber(to),
      body: `[${templateName}] ${bodyParams.join(' | ')}`,
      messageType: 'template',
      wamid,
      status: 'sent',
    });

    return wamid;
  } catch (err) {
    console.error('[MetaWhatsApp Exception]', err.message);
    return null;
  }
}

/**
 * Confirmación de pedido al cliente.
 * Plantilla: v2_gastrored_confirmacion_pedido
 * {{1}} Cliente, {{2}} Comercio, {{3}} N° pedido, {{4}} Total, {{5}} Modalidad
 */
export async function sendOrderConfirmation(to, { customerName, brandName, orderId, total, deliveryLabel, tenantId }) {
  return sendTemplateMessage(to, 'v2_gastrored_confirmacion_pedido', [
    customerName, brandName, String(orderId), String(total), deliveryLabel,
  ], tenantId);
}

const STATUS_LABELS = {
  ready: 'Listo para retirar',
  delivering: 'En camino',
  cancelled: 'Cancelado',
};

/**
 * Actualización de estado al cliente (listo/en camino/cancelado — 'delivered'
 * usa la plantilla dedicada de cierre, no esta).
 * Plantilla: v2_gastrored_pedido_actualizacion
 * {{1}} Cliente, {{2}} N° pedido, {{3}} Comercio, {{4}} Estado
 */
export async function sendOrderStatusUpdate(to, { customerName, orderId, brandName, status, tenantId }) {
  const label = STATUS_LABELS[status];
  if (!label) return null;
  return sendTemplateMessage(to, 'v2_gastrored_pedido_actualizacion', [
    customerName, String(orderId), brandName, label,
  ], tenantId);
}

/**
 * Cierre del pedido entregado.
 * Plantilla: v2_gastrored_pedido_entregado
 * {{1}} Cliente, {{2}} N° pedido, {{3}} Comercio
 */
export async function sendOrderDelivered(to, { customerName, orderId, brandName, tenantId }) {
  return sendTemplateMessage(to, 'v2_gastrored_pedido_entregado', [
    customerName, String(orderId), brandName,
  ], tenantId);
}

/** Respuesta en texto libre (ventana de 24hs de servicio al cliente). */
export async function sendFreeformReply(to, text, tenantId = null) {
  const config = await getConfig();
  if (!config) return false;
  try {
    const response = await fetch(`${GRAPH_API_URL}/${config.phoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: formatPhoneNumber(to),
        type: 'text',
        text: { body: text },
      }),
    });
    const data = await response.json();
    if (!response.ok) {
      console.error('[MetaWhatsApp Freeform Error]', JSON.stringify(data));
      return false;
    }

    persistMessage({
      tenantId,
      direction: 'OUT',
      contactPhone: formatPhoneNumber(to),
      body: text,
      messageType: 'text',
      wamid: data?.messages?.[0]?.id ?? null,
      status: 'sent',
    });

    return true;
  } catch (err) {
    console.error('[MetaWhatsApp Freeform Exception]', err.message);
    return false;
  }
}
