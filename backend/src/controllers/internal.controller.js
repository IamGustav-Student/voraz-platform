import { query } from '../config/db.js';

/**
 * Métricas de solo lectura para el Ecosystem Overview (ops-dashboard).
 * Autenticado con secret compartido vía X-Internal-Key — mismo patrón que
 * usan VendemaxWeb y Vitta Red. No expone datos de clientes ni pedidos.
 */
export const getInternalMetrics = async (req, res) => {
  const expected = process.env.INTERNAL_METRICS_KEY;
  const key = req.headers['x-internal-key'];
  if (!expected || key !== expected) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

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
