import { query } from '../config/db.js';

/**
 * Devuelve el tenant_id del tenant actual (puede ser integer o string subdomain).
 */
export function getTenantId(req) {
  return req.tenant?.id ?? req.store?.id ?? 1;
}

/**
 * Resuelve el store_id (integer) para el tenant actual.
 * - Si ya es un número, lo devuelve directamente.
 * - Si es string (subdomain), busca el store INTEGER correspondiente.
 * - Fallback seguro: 1 (store original Gastro Red).
 */
export async function getStoreId(req) {
  const tenantId = getTenantId(req);

  // Ya es integer
  if (typeof tenantId === 'number' || /^\d+$/.test(String(tenantId))) {
    return parseInt(tenantId, 10);
  }

  // Es string subdomain — resolver a integer
  try {
    const r = await query(
      `SELECT id FROM stores
       WHERE tenant_id::varchar = $1::varchar
       ORDER BY id ASC LIMIT 1`,
      [tenantId]
    );
    const found = r.rows[0]?.id;
    if (found != null) return parseInt(found, 10);
  } catch (err) {
    console.error('getStoreId lookup error:', err?.message);
  }

  return 1;
}

/**
 * Datos de marca del comercio para emails/mensajes al cliente — mismo
 * patrón COALESCE que usa GET /api/settings, para que la notificación se
 * vea con la marca del restaurante y no la de la plataforma GastroRed.
 */
export async function getTenantBranding(tenantId) {
  try {
    const r = await query(
      `SELECT t.brand_name,
              COALESCE(ts.primary_color, t.brand_color_primary) as primary_color,
              COALESCE(ts.logo_url, t.brand_logo_url) as logo_url
       FROM tenants t
       LEFT JOIN tenant_settings ts ON ts.tenant_id_fk = t.id
       WHERE t.id::text = $1::text OR t.subdomain = $1::text
       ORDER BY ts.updated_at DESC NULLS LAST
       LIMIT 1`,
      [String(tenantId)]
    );
    const row = r.rows[0] || {};
    return {
      brandName: row.brand_name || 'GastroRed',
      primaryColor: row.primary_color || '#E30613',
      logoUrl: row.logo_url || null,
    };
  } catch (err) {
    console.error('getTenantBranding error:', err?.message);
    return { brandName: 'GastroRed', primaryColor: '#E30613', logoUrl: null };
  }
}
