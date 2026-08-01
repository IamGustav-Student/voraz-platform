import { pool, query } from '../config/db.js';
import { getStoreId, getTenantId, getTenantBranding } from '../utils/tenant.js';
import { notifyNewOrder } from './push.controller.js';
import { sendOrderConfirmationEmail } from '../utils/mailer.js';
import { sendOrderConfirmation as sendWhatsappOrderConfirmation } from '../services/metaWhatsapp.service.js';

// Points helper removed as it's now per product

export const createOrder = async (req, res) => {
    const {
        customer_name, customer_phone, customer_email, order_type,
        delivery_address, store_id: bodyStoreId, items, notes, total: frontendTotal,
        user_id, points_redeemed: requestedPoints, payment_method
    } = req.body;

    if (!customer_name || !customer_phone || !order_type || !items?.length) {
        return res.status(400).json({ status: 'error', message: 'Datos incompletos.' });
    }
    
    const tenantId = getTenantId(req);
    const tenantStoreId = await getStoreId(req);
    let store_id = tenantStoreId;
    if (bodyStoreId != null) {
        const storeCheck = await query(
            'SELECT id FROM stores WHERE id = $1 AND CAST(tenant_id AS VARCHAR) = CAST($2 AS VARCHAR) LIMIT 1',
            [bodyStoreId, tenantId]
        );
        if (storeCheck.rows.length) store_id = storeCheck.rows[0].id;
    }

    const resolvedPaymentMethod = payment_method === 'cash' ? 'cash' : 'mercadopago';
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        const loyaltyRes = await client.query(
            `SELECT loyalty_enabled, points_redeem_value, orders_paused, delivery_fee, free_delivery_min
             FROM tenant_settings
             WHERE tenant_id_fk::text = $1::text OR tenant_id::text = $1::text
             LIMIT 1`,
            [String(tenantId)]
        );
        const settings = loyaltyRes.rows[0] || { loyalty_enabled: false, points_redeem_value: 0, orders_paused: false, delivery_fee: 0, free_delivery_min: null };

        // REFUERZO DE SEGURIDAD: Validar si el comercio está pausado
        if (settings.orders_paused) {
            throw new Error('Lo sentimos, el comercio no está aceptando nuevos pedidos en este momento.');
        }

        const pointsRedeemValue = parseFloat(settings.points_redeem_value) || 0;
        const deliveryFee = parseFloat(settings.delivery_fee) || 0;
        const freeDeliveryMin = settings.free_delivery_min != null ? parseFloat(settings.free_delivery_min) : null;

        // 2. Bloqueo y obtención de productos frescos (Anti-concurrencia de stock y precios)
        const productIds = [...new Set(items.map((i) => i.product_id))];
        const placeholders = productIds.map((_, i) => `$${i + 1}`).join(',');
        const lockResult = await client.query(
            `SELECT id, price, COALESCE(stock, 0) as stock, store_id, points_earned 
             FROM products WHERE id IN (${placeholders}) FOR UPDATE`,
            productIds
        );
        const productsById = Object.fromEntries(lockResult.rows.map((r) => [r.id, r]));

        // 3. Cálculo de Subtotal y Puntos Ganados (Lado del servidor)
        let calculatedSubtotal = 0;
        let totalPointsEarned = 0;

        const qtyByProduct = {};
        for (const item of items) {
            const product = productsById[item.product_id];
            if (!product) throw new Error(`Producto ${item.product_id} no disponible.`);
            if (product.store_id != null && product.store_id !== store_id) throw new Error('Producto no pertenece al comercio.');
            
            const qty = parseInt(item.quantity, 10) || 0;
            if (product.stock < qty) throw new Error(`Stock insuficiente para ${item.product_name || 'producto'}.`);
            
            calculatedSubtotal += parseFloat(product.price) * qty;
            if (settings.loyalty_enabled) {
                totalPointsEarned += (parseInt(product.points_earned, 10) || 0) * qty;
            }
            qtyByProduct[item.product_id] = (qtyByProduct[item.product_id] || 0) + qty;
        }

        // 4. Lógica de Redención (Con bloqueo FOR UPDATE en Usuario)
        let pointsDiscount = 0;
        let actualPointsRedeemed = 0;

        if (user_id && requestedPoints > 0 && settings.loyalty_enabled && pointsRedeemValue > 0) {
            const userRes = await client.query('SELECT points FROM users WHERE id = $1 FOR UPDATE', [user_id]);
            if (userRes.rows.length === 0) throw new Error('Usuario no encontrado.');
            
            const POINTS_BLOCK = 500;
            const pointValue = pointsRedeemValue / POINTS_BLOCK;
            const availablePoints = userRes.rows[0].points;

            const maxPointsByUser = availablePoints;
            const maxPointsBySubtotal = Math.floor(calculatedSubtotal / pointValue);
            
            actualPointsRedeemed = Math.min(requestedPoints, maxPointsByUser, maxPointsBySubtotal);
            pointsDiscount = actualPointsRedeemed * pointValue;

            if (actualPointsRedeemed > 0) {
                await client.query('UPDATE users SET points = points - $1 WHERE id = $2', [actualPointsRedeemed, user_id]);
                // Log de redención inmediato (El earning es diferido)
                await client.query(
                    `INSERT INTO points_history (user_id, points, type, description) VALUES ($1,$2,'redeemed',$3)`,
                    [user_id, -actualPointsRedeemed, `Canje en pedido pendiente`]
                );
            }
        }

        // Costo de envío: tarifa plana del comercio, salvo que el subtotal
        // alcance el mínimo configurado para envío gratis. Antes order_type
        // 'delivery' nunca sumaba nada — el envío no se cobraba jamás.
        const deliveryCost = (order_type === 'delivery' && !(freeDeliveryMin != null && calculatedSubtotal >= freeDeliveryMin))
            ? deliveryFee
            : 0;

        const finalTotal = Math.max(0, calculatedSubtotal - pointsDiscount + deliveryCost);

        // 5. Insertar Orden
        const orderResult = await client.query(
            `INSERT INTO orders
             (customer_name, customer_phone, customer_email, order_type, delivery_address, store_id, total, notes,
              user_id, points_earned, points_redeemed, points_discount, payment_method, status, delivery_cost)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'pending',$14) RETURNING id`,
            [
                customer_name, customer_phone, customer_email?.trim() || null, order_type, delivery_address || null, store_id,
                finalTotal, notes || null, user_id || null, totalPointsEarned,
                actualPointsRedeemed, pointsDiscount, resolvedPaymentMethod, deliveryCost
            ]
        );
        const orderId = orderResult.rows[0].id;

        // 6. Insertar ítems y Actualizar Stock
        for (const item of items) {
            const product = productsById[item.product_id];
            await client.query(
                `INSERT INTO order_items (order_id, product_id, product_name, product_price, quantity, notes, subtotal) 
                 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                [orderId, item.product_id, item.product_name || 'Producto', product.price, item.quantity, item.notes || null, (product.price * item.quantity)]
            );
            await client.query(
                'UPDATE products SET stock = stock - $1 WHERE id = $2',
                [item.quantity, item.product_id]
            );
        }

        // Vincular el historial de puntos a la orden creada
        if (actualPointsRedeemed > 0) {
            await client.query('UPDATE points_history SET order_id = $1 WHERE user_id = $2 AND order_id IS NULL AND type = \'redeemed\'', [orderId, user_id]);
        }

        // 7. Acreditación de puntos ELIMINADA de aquí.
        // Ahora se acreditan únicamente cuando el administrador marca el pedido como 'entregado'.

        await client.query('COMMIT');

        // Notificación Push asíncrona para el dueño del comercio
        notifyNewOrder(tenantId, { id: orderId, customer_name, total: finalTotal });

        // Email de confirmación asíncrono para el CLIENTE (si dejó su email)
        if (customer_email?.trim()) {
            getTenantBranding(tenantId).then((branding) => {
                sendOrderConfirmationEmail({
                    to: customer_email.trim(),
                    ...branding,
                    orderId,
                    customerName: customer_name,
                    items: items.map((i) => ({
                        product_name: i.product_name || 'Producto',
                        quantity: i.quantity,
                        subtotal: (productsById[i.product_id]?.price || 0) * i.quantity,
                    })),
                    subtotal: calculatedSubtotal,
                    deliveryCost,
                    total: finalTotal,
                    orderType: order_type,
                    address: delivery_address,
                }).catch((err) => console.error('[Order Confirmation Email Error]', err));
            }).catch((err) => console.error('[Order Confirmation Branding Error]', err));
        }

        // WhatsApp de confirmación asíncrono — el teléfono siempre está
        // presente (es obligatorio), a diferencia del email. Si la plantilla
        // todavía está pendiente de aprobación o Meta no está configurado,
        // sendTemplateMessage devuelve null y no rompe nada (el email ya
        // cubre al cliente).
        getTenantBranding(tenantId).then((branding) => {
            sendWhatsappOrderConfirmation(customer_phone, {
                customerName: customer_name,
                brandName: branding.brandName,
                orderId,
                total: finalTotal,
                deliveryLabel: order_type === 'delivery' ? '🛵 Delivery' : '🏪 Retiro en local',
                tenantId,
            }).catch((err) => console.error('[Order Confirmation WhatsApp Error]', err));
        }).catch((err) => console.error('[Order Confirmation WhatsApp Branding Error]', err));

        res.status(201).json({ status: 'success', data: { order_id: orderId, final_total: finalTotal, points_earned: totalPointsEarned } });

    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Error procesando orden maestra:', error.message);
        res.status(400).json({ status: 'error', message: error.message });
    } finally {
        client.release();
    }
};

// Solo dígitos, y solo los últimos 8 — tolera que el cliente tipee el
// teléfono con o sin código de país/guiones distinto a como quedó guardado.
const lastDigits = (phone) => String(phone || '').replace(/\D/g, '').slice(-8);

export const getOrderById = async (req, res) => {
    const { id } = req.params;
    const { phone } = req.query;
    const storeId = await getStoreId(req);
    try {
        const orderResult = await query(
            `SELECT o.*, s.name as store_name
             FROM orders o LEFT JOIN stores s ON o.store_id = s.id
             WHERE o.id = $1 AND o.store_id = $2`,
            [id, storeId]
        );
        if (!orderResult.rows.length) {
            return res.status(404).json({ status: 'error', message: 'Pedido no encontrado.' });
        }
        const order = orderResult.rows[0];

        // Endpoint público sin login — sin este chequeo, cualquiera que
        // adivine un ID secuencial ve nombre/teléfono/dirección del cliente.
        if (!phone || lastDigits(phone) !== lastDigits(order.customer_phone)) {
            return res.status(403).json({ status: 'error', message: 'Verificación requerida: indicá el teléfono del pedido.' });
        }

        const itemsResult = await query('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [id]);
        res.json({ status: 'success', data: { ...order, items: itemsResult.rows } });
    } catch (error) {
        res.status(500).json({ status: 'error', message: error.message });
    }
};

export const updateOrderStatus = async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;
    const storeId = await getStoreId(req);

    const validStatuses = ['pending', 'confirmed', 'preparing', 'ready', 'delivering', 'delivered', 'cancelled'];
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ status: 'error', message: 'Estado inválido.' });
    }

    try {
        const client = await pool.connect();
        await client.query('BEGIN');

        const orderRes = await client.query(
            'SELECT * FROM orders WHERE id = $1 AND store_id = $2 FOR UPDATE',
            [id, storeId]
        );
        if (!orderRes.rows.length) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(404).json({ status: 'error', message: 'Pedido no encontrado.' });
        }
        const order = orderRes.rows[0];

        // 1. Acreditación Diferida de Puntos (Solo si passa a delivered)
        if (status === 'delivered' && order.status !== 'delivered' && order.user_id && (order.points_earned || 0) > 0) {
            const loyaltyCheck = await client.query(
                'SELECT loyalty_enabled FROM tenant_settings WHERE tenant_id_fk = $1',
                [getTenantId(req)]
            );
            
            if (loyaltyCheck.rows[0]?.loyalty_enabled) {
                const alreadyEarned = await client.query(
                    `SELECT id FROM points_history WHERE order_id = $1 AND type = 'earned'`,
                    [id]
                );
                if (!alreadyEarned.rows.length) {
                    await client.query('UPDATE users SET points = points + $1 WHERE id = $2', [order.points_earned, order.user_id]);
                    await client.query(
                        `INSERT INTO points_history (user_id, order_id, points, type, description) VALUES ($1,$2,$3,'earned',$4)`,
                        [order.user_id, id, order.points_earned, `Puntos ganados por pedido #${id}`]
                    );
                }
            }
        }

        // 2. Devolución de Puntos por Cancelación
        if (status === 'cancelled' && order.status !== 'cancelled' && order.user_id && (order.points_redeemed || 0) > 0) {
            const alreadyRefunded = await client.query(
                `SELECT id FROM points_history WHERE order_id = $1 AND type = 'refund'`,
                [id]
            );
            if (!alreadyRefunded.rows.length) {
                await client.query('UPDATE users SET points = points + $1 WHERE id = $2', [order.points_redeemed, order.user_id]);
                await client.query(
                    `INSERT INTO points_history (user_id, order_id, points, type, description) VALUES ($1,$2,$3,'refund',$4)`,
                    [order.user_id, id, order.points_redeemed, `Devolución de puntos por cancelación de pedido #${id}`]
                );
            }
        }

        // 3. Actualizar estado de la orden (con delivered_at logic)
        const updateResult = await client.query(
            `UPDATE orders 
             SET status = $1, 
                 delivered_at = CASE 
                   WHEN $1::varchar = 'delivered' THEN COALESCE(delivered_at, NOW()) 
                   ELSE NULL::timestamp 
                 END,
                 updated_at = NOW() 
             WHERE id = $2 RETURNING *`,
            [status, id]
        );
        
        await client.query('COMMIT');
        client.release();
        res.json({ status: 'success', data: updateResult.rows[0] });
    } catch (error) {
        console.error('Error actualizando estado de orden maestro:', error);
        res.status(500).json({ status: 'error', message: error.message });
    }
};
