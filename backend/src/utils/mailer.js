/**
 * Mailer — usa Resend (HTTP API) para envío de emails.
 * No SMTP, no problemas de IPv6 en Railway.
 *
 * Variable de entorno requerida:
 *   RESEND_API_KEY   → se obtiene en resend.com (gratis, 3000 emails/mes)
 *
 * Variable opcional (para el remitente):
 *   SMTP_FROM        → e.g. "Gastro Red <contacto@programadorgs.com.ar>"
 *                      (requiere dominio verificado en Resend)
 *                      Si no está configurado, usa el dominio de onboarding de Resend.
 *
 * Modo desarrollo (sin RESEND_API_KEY):
 *   Imprime el link en consola para poder probar sin configurar nada.
 */

import { Resend } from 'resend';

let resendClient = null;

const getClient = () => {
  if (!resendClient) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return null;
    resendClient = new Resend(apiKey);
  }
  return resendClient;
};

/**
 * Envía el email de recuperación de contraseña.
 * @returns {{ sent: boolean, devToken?: string }}
 */
export const sendPasswordResetEmail = async ({ to, resetUrl, brandName = 'Gastro Red', rawToken = null }) => {
  const client = getClient();

  if (!client) {
    // Modo desarrollo: sin API key, logueamos el link en consola
    console.log('\n[MAILER DEV] Simulación de email (RESEND_API_KEY no configurado):');
    console.log(`  → Para: ${to}`);
    console.log(`  → Link: ${resetUrl}\n`);
    return { sent: false, devToken: rawToken };
  }

  // El remitente: si el dominio está verificado en Resend, usa SMTP_FROM.
  // Si no, Resend rechaza el envío desde dominios no verificados excepto resend.dev.
  const from = process.env.SMTP_FROM || `${brandName} <onboarding@resend.dev>`;

  try {
    const { data, error } = await resendClient.emails.send({
      from,
      to: [to],
      subject: `Restablecé tu contraseña — ${brandName}`,
      html: `
        <!DOCTYPE html>
        <html lang="es">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>Recuperar contraseña — ${brandName}</title>
        </head>
        <body style="margin:0;padding:0;background:#0a0a0a;font-family:'Segoe UI',Arial,sans-serif;">
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a;padding:40px 0;">
            <tr>
              <td align="center">
                <table width="600" cellpadding="0" cellspacing="0" style="background:#111;border-radius:16px;overflow:hidden;border:1px solid #222;">
                  <!-- Header -->
                  <tr>
                    <td style="background:linear-gradient(135deg,#E30613,#c0001a);padding:36px 40px;text-align:center;">
                      <h1 style="margin:0;color:#fff;font-size:28px;font-weight:900;letter-spacing:-0.5px;">${brandName}</h1>
                      <p style="margin:8px 0 0;color:rgba(255,255,255,0.75);font-size:14px;">Recuperación de contraseña</p>
                    </td>
                  </tr>
                  <!-- Body -->
                  <tr>
                    <td style="padding:40px;">
                      <h2 style="margin:0 0 16px;color:#fff;font-size:20px;font-weight:700;">¿Olvidaste tu contraseña?</h2>
                      <p style="margin:0 0 24px;color:#aaa;font-size:15px;line-height:1.6;">
                        Recibimos una solicitud para restablecer la contraseña de tu cuenta. 
                        Si no fuiste vos, ignorá este email — tu contraseña no cambiará.
                      </p>
                      <div style="text-align:center;margin:32px 0;">
                        <a href="${resetUrl}" 
                           style="display:inline-block;background:#E30613;color:#fff;text-decoration:none;padding:14px 36px;border-radius:10px;font-size:16px;font-weight:800;letter-spacing:0.5px;">
                          Restablecer contraseña
                        </a>
                      </div>
                      <p style="margin:24px 0 0;color:#666;font-size:13px;line-height:1.5;">
                        Este link es válido por <strong style="color:#aaa;">1 hora</strong>. 
                      </p>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
        </html>
      `,
      text: `Restablecé tu contraseña en: ${resetUrl}\nEste link expira en 1 hora.`,
    });

    if (error) {
      console.error(`[MAILER ERROR] Resend devolvió error para ${to}:`, error);
      throw new Error(error.message || 'Error al enviar email via Resend');
    }

    console.log(`[MAILER] Email enviado correctamente a ${to}. ID: ${data?.id}`);
    return { sent: true };

  } catch (error) {
    console.error(`[MAILER ERROR] Falló el envío a ${to}:`, error.message);
    throw error;
  }
};

/**
 * Envía email de bienvenida por inicio de Trial.
 */
export const sendTrialWelcomeEmail = async ({ to, brandName, subdomain, trialDays = 7 }) => {
  const client = getClient();
  const url = `https://${subdomain}.gastrored.com.ar`;
  const adminUrl = `https://${subdomain}.gastrored.com.ar/admin`;

  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <body style="margin:0;padding:20px;background:#0a0a0a;color:#fff;font-family:sans-serif;">
      <div style="max-width:600px;margin:0 auto;background:#111;padding:40px;border-radius:16px;border:1px solid #222;">
        <h1 style="color:#E30613;margin-top:0;">¡Bienvenido a Gastro Red! 🚀</h1>
        <p style="font-size:16px;color:#ccc;">Hola <strong>${brandName}</strong>, tu prueba gratuita de <strong>${trialDays} días</strong> ha comenzado con éxito.</p>
        <p style="color:#aaa;">Tu plataforma ya está online y lista para configurar:</p>
        <div style="background:#222;padding:20px;border-radius:10px;margin:20px 0;">
          <p style="margin:5px 0;"><strong>Tu Web:</strong> <a href="${url}" style="color:#E30613;">${url}</a></p>
          <p style="margin:5px 0;"><strong>Panel Admin:</strong> <a href="${adminUrl}" style="color:#E30613;">${adminUrl}</a></p>
        </div>
        <p style="color:#aaa;">Aprovechá estos <strong>${trialDays} días</strong> para cargar tus productos y configurar tu MercadoPago.</p>
        <hr style="border:0;border-top:1px solid #333;margin:30px 0;">
        <p style="font-size:12px;color:#666;">Si tenés dudas, respondé a este email o contactanos por WhatsApp.</p>
      </div>
    </body>
    </html>
  `;

  if (!client) {
    console.log(`\n[MAILER DEV] Trial Welcome for ${brandName} (${to})`);
    console.log(`  → Trial Days: ${trialDays}, URL: ${url}\n`);
    return { sent: false };
  }

  const from = process.env.SMTP_FROM || `Gastro Red <onboarding@resend.dev>`;
  return resendClient.emails.send({
    from,
    to: [to],
    subject: `🚀 ¡Bienvenido a Gastro Red! — Tu acceso a ${brandName}`,
    html
  });
};

/**
 * Envía email de confirmación de compra de suscripción.
 */
export const sendSubscriptionWelcomeEmail = async ({ to, brandName, planType, amount }) => {
  const client = getClient();
  const html = `
    <!DOCTYPE html>
    <html lang="es">
    <body style="margin:0;padding:20px;background:#0a0a0a;color:#fff;font-family:sans-serif;">
      <div style="max-width:600px;margin:0 auto;background:#111;padding:40px;border-radius:16px;border:1px solid #222;">
        <h1 style="color:#fbbf24;margin-top:0;">¡Pago Confirmado! 🏆</h1>
        <p style="font-size:16px;color:#ccc;">Hola <strong>${brandName}</strong>, tu suscripción al plan <strong>${planType}</strong> ya está activa.</p>
        <div style="background:#222;padding:20px;border-radius:10px;margin:20px 0;">
          <p style="margin:5px 0;"><strong>Plan:</strong> ${planType}</p>
          <p style="margin:5px 0;"><strong>Monto:</strong> $${amount}</p>
          <p style="margin:5px 0;"><strong>Estado:</strong> Activo ✅</p>
        </div>
        <p style="color:#aaa;">Gracias por confiar en Gastro Red para hacer crecer tu negocio.</p>
        <hr style="border:0;border-top:1px solid #333;margin:30px 0;">
        <p style="font-size:12px;color:#666;">Recordá que podés gestionar tu suscripción desde el panel de administrador.</p>
      </div>
    </body>
    </html>
  `;

  if (!client) {
    console.log(`\n[MAILER DEV] Subscription Success for ${brandName} (${to})`);
    console.log(`  → Plan: ${planType}, Amount: ${amount}\n`);
    return { sent: false };
  }

  const from = process.env.SMTP_FROM || `Gastro Red <onboarding@resend.dev>`;
  return resendClient.emails.send({
    from,
    to: [to],
    subject: `✅ Pago Confirmado — Plan ${planType} en Gastro Red`,
    html
  });
};

const fmtMoney = (n) => Number(n || 0).toLocaleString('es-AR');

/**
 * Envolvente HTML compartida para los emails de pedido — usa la marca del
 * COMERCIO (nombre, color, logo), no la de la plataforma GastroRed. Antes
 * los 4 emails existentes en este archivo estaban harcodeados con el rojo
 * de Gastro Red sin importar qué tenant disparaba el envío.
 */
const orderEmailShell = ({ brandName, primaryColor, logoUrl, headerEmoji, headerTitle, headerSubtitle, bodyHtml }) => `
  <!DOCTYPE html>
  <html lang="es">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${headerTitle} — ${brandName}</title>
  </head>
  <body style="margin:0;padding:0;background:#0a0a0a;font-family:'Segoe UI',Arial,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#0a0a0a;padding:40px 0;">
      <tr>
        <td align="center">
          <table width="600" cellpadding="0" cellspacing="0" style="background:#111;border-radius:16px;overflow:hidden;border:1px solid #222;">
            <tr>
              <td style="background:${primaryColor};padding:32px 40px;text-align:center;">
                ${logoUrl ? `<img src="${logoUrl}" alt="${brandName}" style="max-height:48px;margin-bottom:12px;">` : ''}
                <h1 style="margin:0;color:#fff;font-size:24px;font-weight:900;letter-spacing:-0.5px;">${headerEmoji} ${headerTitle}</h1>
                <p style="margin:8px 0 0;color:rgba(255,255,255,0.85);font-size:14px;">${headerSubtitle}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:40px;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:0 40px 32px;">
                <hr style="border:0;border-top:1px solid #222;margin:0 0 20px;">
                <p style="margin:0;color:#555;font-size:11px;text-align:center;">Enviado por ${brandName} vía GastroRed</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
`;

const itemsTableHtml = (items) => `
  <table width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0;">
    ${items.map(i => `
      <tr>
        <td style="padding:8px 0;color:#ccc;font-size:14px;border-bottom:1px solid #1e1e1e;">
          ${i.product_name} <span style="color:#666;">x${i.quantity}</span>
        </td>
        <td style="padding:8px 0;color:#fff;font-size:14px;text-align:right;border-bottom:1px solid #1e1e1e;">
          $${fmtMoney(i.subtotal)}
        </td>
      </tr>
    `).join('')}
  </table>
`;

const sendViaResend = async ({ to, from, subject, html, devLabel, devDetail }) => {
  const client = getClient();
  if (!client) {
    console.log(`\n[MAILER DEV] ${devLabel} (${to})`);
    if (devDetail) console.log(`  → ${devDetail}\n`);
    return { sent: false };
  }
  try {
    const { data, error } = await resendClient.emails.send({ from, to: [to], subject, html });
    if (error) {
      console.error(`[MAILER ERROR] Resend devolvió error para ${to}:`, error);
      return { sent: false };
    }
    console.log(`[MAILER] ${devLabel} enviado a ${to}. ID: ${data?.id}`);
    return { sent: true };
  } catch (error) {
    console.error(`[MAILER ERROR] Falló el envío a ${to}:`, error.message);
    return { sent: false };
  }
};

/**
 * Confirmación de pedido — al cliente, apenas se crea el pedido.
 */
export const sendOrderConfirmationEmail = async ({ to, brandName, primaryColor = '#E30613', logoUrl, orderId, customerName, items, subtotal, deliveryCost, total, orderType, address }) => {
  const bodyHtml = `
    <h2 style="margin:0 0 8px;color:#fff;font-size:20px;font-weight:700;">¡Gracias por tu pedido, ${customerName}!</h2>
    <p style="margin:0 0 20px;color:#aaa;font-size:14px;">Pedido <strong style="color:#fff;">#${orderId}</strong> recibido y confirmado.</p>
    ${itemsTableHtml(items)}
    ${deliveryCost > 0 ? `
      <div style="display:flex;justify-content:space-between;color:#999;font-size:13px;margin-bottom:6px;">
        <span>Envío</span><span>$${fmtMoney(deliveryCost)}</span>
      </div>` : ''}
    <div style="border-top:1px solid #333;margin-top:12px;padding-top:12px;display:flex;justify-content:space-between;">
      <span style="color:#fff;font-weight:800;text-transform:uppercase;font-size:13px;">Total</span>
      <span style="color:${primaryColor};font-weight:900;font-size:18px;">$${fmtMoney(total)}</span>
    </div>
    <div style="margin-top:24px;background:#1a1a1a;border-radius:10px;padding:16px;">
      <p style="margin:0 0 4px;color:#888;font-size:12px;text-transform:uppercase;font-weight:700;">Tipo de entrega</p>
      <p style="margin:0;color:#fff;font-size:14px;">${orderType === 'delivery' ? `🛵 Delivery — ${address || ''}` : '🏪 Retiro en local'}</p>
    </div>
  `;
  const html = orderEmailShell({
    brandName, primaryColor, logoUrl,
    headerEmoji: '✅', headerTitle: 'Pedido confirmado', headerSubtitle: brandName,
    bodyHtml,
  });
  return sendViaResend({
    to, from: process.env.SMTP_FROM || `${brandName} <onboarding@resend.dev>`,
    subject: `✅ Pedido #${orderId} confirmado — ${brandName}`,
    html, devLabel: `Order Confirmation #${orderId}`, devDetail: `Total: $${total}`,
  });
};

const STATUS_EMAIL_META = {
  ready:      { emoji: '📦', title: 'Tu pedido está listo', subtitle: 'Podés pasar a retirarlo', message: 'Tu pedido ya está listo para retirar en el local.' },
  delivering: { emoji: '🛵', title: 'Tu pedido está en camino', subtitle: '¡Ya casi llega!', message: 'El repartidor ya salió con tu pedido.' },
  delivered:  { emoji: '🎉', title: '¡Pedido entregado!', subtitle: 'Gracias por tu compra', message: 'Esperamos que lo disfrutes. ¡Gracias por elegirnos!' },
  cancelled:  { emoji: '❌', title: 'Pedido cancelado', subtitle: '', message: 'Tu pedido fue cancelado. Si tenés dudas, contactanos.' },
};

/**
 * Actualización de estado — al cliente, en las transiciones que le importan
 * (listo / en camino / entregado / cancelado). No se manda una por cada
 * estado interno (pending→confirmed→preparing no generan email, son ruido).
 */
export const sendOrderStatusEmail = async ({ to, brandName, primaryColor = '#E30613', logoUrl, orderId, status, customerName }) => {
  const meta = STATUS_EMAIL_META[status];
  if (!meta) return { sent: false };

  const bodyHtml = `
    <h2 style="margin:0 0 8px;color:#fff;font-size:20px;font-weight:700;">Hola ${customerName}!</h2>
    <p style="margin:0 0 20px;color:#aaa;font-size:15px;line-height:1.6;">${meta.message}</p>
    <div style="background:#1a1a1a;border-radius:10px;padding:16px;text-align:center;">
      <p style="margin:0;color:#666;font-size:12px;text-transform:uppercase;font-weight:700;">Pedido</p>
      <p style="margin:4px 0 0;color:${primaryColor};font-size:22px;font-weight:900;">#${orderId}</p>
    </div>
  `;
  const html = orderEmailShell({
    brandName, primaryColor, logoUrl,
    headerEmoji: meta.emoji, headerTitle: meta.title, headerSubtitle: meta.subtitle,
    bodyHtml,
  });
  return sendViaResend({
    to, from: process.env.SMTP_FROM || `${brandName} <onboarding@resend.dev>`,
    subject: `${meta.emoji} ${meta.title} — Pedido #${orderId}`,
    html, devLabel: `Order Status (${status}) #${orderId}`,
  });
};

/**
 * Envía una notificación administrativa al dueño de la plataforma.
 */
export const sendAdminNotification = async ({ subject, html }) => {
  const client = getClient();
  const adminEmail = process.env.ADMIN_EMAIL;

  if (!adminEmail) {
    console.warn('[MAILER] ADMIN_EMAIL no configurado. Saltando notificación admin.');
    return { sent: false };
  }

  if (!client) {
    console.log(`\n[MAILER DEV] Admin Notification: ${subject}`);
    console.log(`  → HTML length: ${html.length}\n`);
    return { sent: false };
  }

  const from = process.env.SMTP_FROM || `Gastro Red Alert <onboarding@resend.dev>`;
  return resendClient.emails.send({
    from,
    to: [adminEmail],
    subject: `🔔 [Gastro Red Admin] ${subject}`,
    html
  });
};
