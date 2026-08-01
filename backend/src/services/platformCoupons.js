import { query } from '../config/db.js';

/**
 * Cupones de ProgramadorGS hacia los dueños de negocio (descuento sobre SU
 * suscripción a GastroRed) — distinto de `promos`, que es el restaurante
 * ofreciéndole descuentos a sus propios comensales.
 */
export async function checkCouponValid(code, tenantId) {
  const result = await query(
    `SELECT * FROM platform_coupons WHERE code = $1`,
    [String(code).toUpperCase().trim()]
  );
  const coupon = result.rows[0];

  if (!coupon || !coupon.is_active) return { valid: false, error: 'Cupón inválido o inactivo.' };
  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) return { valid: false, error: 'El cupón ha expirado.' };
  if (coupon.max_uses !== null && coupon.used_count >= coupon.max_uses) return { valid: false, error: 'El cupón ha alcanzado el límite de usos.' };
  if (coupon.tenant_id && tenantId && coupon.tenant_id !== tenantId) return { valid: false, error: 'Este cupón no corresponde a tu negocio.' };

  return { valid: true, coupon };
}

/** No bloqueante — el pago ya se acreditó, un fallo acá no debe alarmar. */
export async function markCouponUsed(code) {
  if (!code) return;
  try {
    await query(`UPDATE platform_coupons SET used_count = used_count + 1 WHERE code = $1`, [String(code).toUpperCase().trim()]);
  } catch (err) {
    console.error('[PlatformCoupons] Error marcando uso:', err.message);
  }
}
