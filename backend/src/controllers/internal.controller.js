import { query } from '../config/db.js';
import { sendFreeformReply, sendTemplateMessage } from '../services/metaWhatsapp.service.js';

/**
 * Middleware compartido para todo /internal/* — mismo patrón de secret
 * compartido (X-Internal-Key) que usan VendemaxWeb y Vitta Red.
 */
export const requireInternalKey = (req, res, next) => {
  const expected = process.env.INTERNAL_METRICS_KEY;
  const key = req.headers['x-internal-key'];
  if (!expected || key !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
};

/**
 * Métricas de solo lectura para el Ecosystem Overview (ops-dashboard).
 * Autenticado con secret compartido vía X-Internal-Key — mismo patrón que
 * usan VendemaxWeb y Vitta Red. No expone datos de clientes ni pedidos.
 */
export const getInternalMetrics = async (req, res) => {
  try {
    const [porEstado, pedidosHoy, pedidosUltimos7, revenueMes, pagosMes, proximosVencimientos] = await Promise.all([
      query("SELECT status, COUNT(*) as count FROM tenants WHERE id != 'voraz' GROUP BY status"),
      query("SELECT COUNT(*) FROM orders WHERE created_at >= date_trunc('day', now())"),
      query("SELECT COUNT(*) FROM orders WHERE created_at >= now() - interval '7 days'"),
      query("SELECT COALESCE(SUM(amount),0) as total FROM subscription_payments WHERE status = 'approved' AND created_at >= date_trunc('month', now())"),
      query("SELECT COUNT(*) FROM subscription_payments WHERE status = 'approved' AND created_at >= date_trunc('month', now())"),
      query(`
        SELECT name, plan_type, subscription_expires_at
        FROM tenants
        WHERE id != 'voraz'
          AND subscription_expires_at IS NOT NULL
          AND subscription_expires_at BETWEEN now() AND now() + interval '7 days'
        ORDER BY subscription_expires_at ASC
        LIMIT 10
      `),
    ]);

    const estados = {};
    let total = 0;
    for (const row of porEstado.rows) {
      estados[row.status] = parseInt(row.count, 10);
      total += parseInt(row.count, 10);
    }

    res.json({
      tenantsTotal: total,
      tenantsActivos: estados['active'] || 0,
      porEstado: estados,
      pedidosHoy: parseInt(pedidosHoy.rows[0].count, 10),
      pedidosUltimos7: parseInt(pedidosUltimos7.rows[0].count, 10),
      revenueMesMatriz: parseFloat(revenueMes.rows[0].total),
      pagosMesMatriz: parseInt(pagosMes.rows[0].count, 10),
      proximosVencimientos: proximosVencimientos.rows.map((t) => ({
        nombre: t.name,
        plan: t.plan_type,
        fechaVencimiento: t.subscription_expires_at,
      })),
    });
  } catch (e) {
    console.error('[Internal Metrics Error]', e);
    res.status(500).json({ error: 'Error interno' });
  }
};

/**
 * Lista de conversaciones de WhatsApp (una fila por contact_phone, con el
 * último mensaje y el tenant asociado si se pudo inferir). Para el inbox
 * centralizado de ops-dashboard.
 */
export const getWhatsappConversations = async (req, res) => {
  try {
    const result = await query(`
      SELECT DISTINCT ON (wm.contact_phone)
        wm.contact_phone,
        wm.contact_name,
        wm.tenant_id,
        t.name AS tenant_name,
        wm.body AS last_message,
        wm.direction AS last_direction,
        wm.created_at AS last_message_at
      FROM whatsapp_messages wm
      LEFT JOIN tenants t ON t.id = wm.tenant_id
      ORDER BY wm.contact_phone, wm.created_at DESC
    `);
    res.json({
      conversations: result.rows.map((r) => ({
        contactPhone: r.contact_phone,
        contactName: r.contact_name,
        tenantId: r.tenant_id,
        tenantName: r.tenant_name,
        lastMessage: r.last_message,
        lastDirection: r.last_direction,
        lastMessageAt: r.last_message_at,
      })),
    });
  } catch (e) {
    console.error('[Internal WhatsApp Conversations Error]', e);
    res.status(500).json({ error: 'Error interno' });
  }
};

/** Historial completo de una conversación, más viejo primero. */
export const getWhatsappConversationMessages = async (req, res) => {
  try {
    const { phone } = req.params;
    const result = await query(
      `SELECT direction, body, message_type, status, wamid, created_at
       FROM whatsapp_messages
       WHERE contact_phone = $1
       ORDER BY created_at ASC
       LIMIT 200`,
      [phone]
    );
    res.json({
      messages: result.rows.map((r) => ({
        direction: r.direction,
        body: r.body,
        messageType: r.message_type,
        status: r.status,
        wamid: r.wamid,
        createdAt: r.created_at,
      })),
    });
  } catch (e) {
    console.error('[Internal WhatsApp Messages Error]', e);
    res.status(500).json({ error: 'Error interno' });
  }
};

/** Responder una conversación desde el inbox de ops-dashboard. */
export const replyToWhatsappConversation = async (req, res) => {
  try {
    const { phone } = req.params;
    const { text, tenantId } = req.body;
    if (!text?.trim()) {
      return res.status(400).json({ error: 'Falta el texto del mensaje' });
    }
    const sent = await sendFreeformReply(phone, text.trim(), tenantId ?? null);
    if (!sent) {
      return res.status(502).json({ error: 'No se pudo enviar el mensaje (ver logs)' });
    }
    res.json({ status: 'sent' });
  } catch (e) {
    console.error('[Internal WhatsApp Reply Error]', e);
    res.status(500).json({ error: 'Error interno' });
  }
};

/**
 * Envío de un template aprobado de Meta (mensaje iniciado por el negocio,
 * ej: campañas de marketing) — a diferencia de /reply, que solo funciona
 * dentro de la ventana de 24hs de servicio al cliente.
 */
export const sendWhatsappTemplate = async (req, res) => {
  try {
    const { phone, templateName, params, tenantId } = req.body ?? {};
    if (!phone || !templateName) {
      return res.status(400).json({ error: 'Faltan phone o templateName' });
    }
    const wamid = await sendTemplateMessage(phone, templateName, params ?? [], tenantId ?? null);
    if (!wamid) {
      return res.status(502).json({ error: 'No se pudo enviar (plantilla no aprobada, o error de Meta — ver logs)' });
    }
    res.json({ status: 'sent', wamid });
  } catch (e) {
    console.error('[Internal WhatsApp Send Template Error]', e);
    res.status(500).json({ error: 'Error interno' });
  }
};

/**
 * Suscriptores (tenants pagos) para el sistema de campañas de ops-dashboard
 * — destinatarios son los dueños de negocio, no los clientes finales.
 */
export const getSubscribers = async (req, res) => {
  try {
    const result = await query(`
      SELECT id, name, admin_email, whatsapp, plan_type, status, subscription_expires_at, created_at
      FROM tenants
      WHERE id != 'voraz'
      ORDER BY name
    `);
    res.json({
      subscribers: result.rows.map((t) => ({
        tenantId: t.id,
        businessName: t.name,
        ownerEmail: t.admin_email,
        ownerPhone: t.whatsapp,
        plan: t.plan_type,
        subscriptionStatus: t.status,
        subscriptionExpiresAt: t.subscription_expires_at,
        customerSince: t.created_at,
      })),
    });
  } catch (e) {
    console.error('[Internal Subscribers Error]', e);
    res.status(500).json({ error: 'Error interno' });
  }
};

/**
 * Crea un cupón desde ops-dashboard (campañas de marketing). El código lo
 * genera el llamador; acá solo se persiste + valida unicidad.
 */
export const createCoupon = async (req, res) => {
  try {
    const { code, discountPercent, tenantId, expiresAt, singleUse } = req.body ?? {};
    if (!code || !discountPercent) {
      return res.status(400).json({ error: 'Faltan code o discountPercent' });
    }

    const result = await query(
      `INSERT INTO platform_coupons (code, discount_percent, max_uses, tenant_id, expires_at, is_active)
       VALUES ($1, $2, $3, $4, $5, true) RETURNING *`,
      [
        String(code).toUpperCase().trim(),
        Number(discountPercent),
        singleUse === false ? null : 1,
        tenantId ?? null,
        expiresAt ? new Date(expiresAt) : null,
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'El código de cupón ya existe' });
    }
    console.error('[Internal Create Coupon Error]', e);
    res.status(500).json({ error: 'Error interno' });
  }
};
