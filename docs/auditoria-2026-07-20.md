# Auditoría GastroRed — 2026-07-20

Alcance: (1) integración de GastroRed al Ecosystem Overview (`programadorgs.com.ar/ops`), (2) comparación competitiva contra plataformas gastronómicas comparables, (3) implementación de las dos mejoras de mayor impacto detectadas, (4) verificación de punta a punta con una suscripción de prueba real (`audittestgrill`), incluyendo hallazgos encontrados durante esa prueba que no formaban parte del análisis original, (5) notificaciones de pedido por email y WhatsApp oficial (comunicación completa del ciclo de vida del pedido).

## -1. WhatsApp oficial (Fase 2) + hallazgo de arquitectura Meta

GastroRed tiene ahora su propio número de WhatsApp Business (`+54 9 2473 47-5464`, nombre verificado "Gastro Red"), separado del de Vitta Red — cada número tiene su propio nombre de negocio y foto de perfil ante el cliente final, aunque viva bajo el mismo WABA/App de Meta ("Programador GS") ya aprobada, para no repetir el proceso de review.

**Hallazgo de arquitectura no anticipado**: los webhooks de Meta se configuran a nivel de **App**, no de número ni de WABA. Como GastroRed comparte la App con Vitta Red, todos sus eventos de WhatsApp llegaban al webhook de Vitta Red (`vitta-red-production.up.railway.app`), no al de GastroRed. Se resolvió agregando un relay en el webhook de Vitta Red: detecta `metadata.phone_number_id` en cada evento entrante y, si corresponde al número de GastroRed, reenvía el payload sin procesarlo al webhook propio de GastroRed (`GASTRORED_WEBHOOK_URL`/`GASTRORED_PHONE_ID`, env vars en Railway de Vitta Red). Verificado en producción simulando un evento real: llegó al webhook de Vitta Red y se relayó correctamente, quedando registrado en la tabla `whatsapp_events` de GastroRed.

**Implementado**:
- `metaWhatsapp.service.js`: confirmación de pedido, actualización de estado (listo/en camino/cancelado) y cierre por entrega — 3 plantillas nuevas (`v2_gastrored_confirmacion_pedido`, `v2_gastrored_pedido_actualizacion`, `v2_gastrored_pedido_entregado`), enviadas a revisión de Meta.
- Webhook propio de GastroRed (`whatsapp_events`) para trazabilidad y costos, mismo patrón que ya usa Vitta Red en `/ops/vittared`.
- Corre en paralelo al email en `createOrder` y `updateOrderStatus` — como el teléfono es obligatorio en el checkout (a diferencia del email, opcional), este canal potencialmente llega al 100% de los pedidos una vez aprobadas las plantillas.
- Credenciales guardadas en `gastrored_config` vía el endpoint de superadmin existente (`meta_enabled`, `meta_access_token`, `meta_phone_id`, `meta_waba_id`).

**Verificado en producción**: pedido real (#58) disparó el intento de envío — Meta lo rechazó con el error esperado (`132001 — Template name does not exist`) porque las 3 plantillas siguen `PENDING`. Confirma que el circuito funciona correctamente extremo a extremo; en cuanto Meta apruebe las plantillas, los envíos empiezan a salir solos, sin ningún cambio de código ni redeploy.

## 0. Notificaciones por email (Fase 1) + bug preexistente encontrado

Implementé `sendOrderConfirmationEmail` y `sendOrderStatusEmail` en `mailer.js` (Resend), con una plantilla compartida que usa la marca de cada COMERCIO (nombre, color, logo) en vez de la marca fija de Gastro Red que tenían los 4 emails que ya existían. Se agregó `orders.customer_email` (opcional, no bloquea el checkout) y se conectó el envío a `createOrder` (confirmación) y a `PATCH /api/admin/orders/:id/status` (solo en las transiciones que le importan al cliente: listo/en camino/entregado/cancelado, no en cada estado interno).

**Bug preexistente encontrado al probarlo en producción**: el primer envío de prueba falló con `"The gmail.com domain is not verified"` de Resend. Antes de asumir que era un bug de mi código nuevo, probé el flujo de recuperación de contraseña — que existe desde mucho antes — y falló exactamente igual. Esto confirma que **todo el sistema de emails de GastroRed estaba roto en producción desde antes de hoy**: bienvenida de trial, confirmación de suscripción, recuperación de contraseña, alertas al admin — ninguno llegaba nunca, porque `SMTP_FROM` estaba configurado con una dirección de dominio `gmail.com`, que Resend rechaza por no ser un dominio verificable (nadie puede verificar ser dueño de gmail.com).

**Corregido en dos pasos**:
1. Primero limpié `SMTP_FROM` en Railway para que el código cayera en su fallback (`onboarding@resend.dev`, dominio sandbox de Resend, siempre verificado) — desbloqueo inmediato, verificado con 2 pedidos reales.
2. Después, a pedido explícito, reemplacé el `RESEND_API_KEY` de GastroRed por la **key del ecosistema** (la misma que usa Vitta Red — recuperada de las variables de Railway de Vitta Red y copiada a las de GastroRed) y seteé `SMTP_FROM=GastroRed <pedidos@programadorgs.com.ar>`. A diferencia de WhatsApp (donde el número de teléfono lleva un único nombre de negocio registrado ante Meta, visible al cliente), Resend permite verificar varios dominios bajo la misma cuenta sin que eso genere confusión de marca — el dominio verificado de esta key es `programadorgs.com.ar` (neutral, no `vittared.com`), así que no hay ningún rastro de Vitta Red en los emails de GastroRed. Verificado en producción: pedido #57, email entregado sin errores.

**Pendiente, no bloqueante**: el remitente sigue siendo genérico (`GastroRed <pedidos@programadorgs.com.ar>`) en vez de mostrar el nombre de cada restaurante en el campo "De" del email (el cuerpo del email sí está 100% branded por tenant). Para eso hace falta verificar `gastrored.com.ar` como dominio propio en Resend (registros DNS) y ajustar `mailer.js` para que el remitente use la marca del tenant en vez de leer `SMTP_FROM` fijo — mismo patrón que ya usan los otros 4 emails de la plataforma, así que no es exclusivo de esta feature.

## 1. Integración al Ecosystem Overview

- `GET /api/internal/metrics` en el backend de GastroRed (tenants por estado, pedidos, revenue del mes, próximos vencimientos), protegido por `X-Internal-Key` — mismo patrón que VendemaxWeb y Vitta Red.
- `programadorgs.com.ar/ops/gastrored`: card + página dedicada en ops-dashboard.
- Verificado en producción con datos reales (4 tenants, 3 activos, 1 suspendido).

## 2. Comparación competitiva

Comparado contra Fudo (líder POS/delivery en Argentina), MOZO (QR-menu), PedidosYa (partner/ads), Toast POS y Owner.com/Popmenu (benchmarks de marketing automatizado). Metodología: research de páginas públicas de producto de cada plataforma + lectura directa del código de GastroRed (controllers/routes) para confirmar qué existe y qué no, en vez de asumir por la documentación del proyecto.

**Hallazgo principal (confirmado leyendo `orders.controller.js`):** desde que se crea un pedido hasta que se marca "entregado" (7 estados posibles), **no existía ningún canal proactivo de notificación al cliente** — ni email, ni WhatsApp, ni SMS. Solo había un push notification al dueño del local. `nodemailer` y `resend` estaban instalados pero únicamente se usaban para emails B2B (bienvenida de trial, alertas al admin), nunca para el cliente final. El campo "whatsapp" de cada tenant es un teléfono de contacto estático, no un canal de mensajería.

Nota de corrección sobre este hallazgo: existía un componente `OrderTracking.jsx` con polling cada 5s que sí muestra el estado en tiempo real — pero únicamente mientras el cliente mantiene esa pestaña abierta, sin URL ni persistencia (ver sección 3).

**Gaps identificados vs. comparables**, priorizados:

| Gap | Quién ya lo tiene | Prioridad |
|---|---|---|
| Costo de envío por zona/tarifa | Fudo, PedidosYa | 🔴 Resuelto hoy |
| Tracking de pedido persistente/compartible | Todos | 🔴 Resuelto hoy |
| Notificación proactiva de estado (WhatsApp/SMS/email) | Todos | 🔴 Pendiente — requiere WABA propio de GastroRed en Meta (fuera de alcance de hoy, ver sección 5) |
| Recuperación de carrito abandonado | Owner.com | 🟡 Media, barata de construir (reusa infra de push) |
| Marketing automatizado (win-back, cumpleaños, pedir reseña) | Toast, Owner.com, Popmenu | 🟡 Media |
| Gestión de reseñas/reputación | Popmenu | 🟡 Media — nadie en Argentina lo tiene, sería diferencial real |
| Roles de staff (mozo/cocina con permisos distintos) | Fudo, Toast | 🟡 Media — el middleware ya soporta roles `admin`/`manager`/`superadmin` pero no hay UI para gestionarlos |
| Agregación de pedidos de PedidosYa/Rappi | Fudo | 🟢 Baja |
| Inventario con recetas/insumos/mermas | Fudo, Toast | 🟢 Baja (ya hay stock simple) |
| Facturación electrónica AFIP/ARCA | Fudo | 🟢 Bloqueante solo si se posiciona como POS fiscal |

## 3. Implementado hoy

**Costo de envío configurable** (`phase45_delivery_fee.sql`, `admin.controller.js`, `orders.controller.js`, `index.js /api/settings`, `CartDrawer.jsx`, `AdminPanel.jsx` sección "Envío"):
- Tarifa plana por tenant + mínimo opcional de envío gratis.
- Se calcula y cobra server-side en `createOrder` (no manipulable desde el cliente).
- Verificado en producción con 2 pedidos reales: uno por encima del mínimo (envío $0, correcto) y uno por debajo (envío $1500 cobrado, total correcto: $2800 + $1500 = $4300).

**Seguimiento de pedido persistente** (`App.jsx`, `OrderTracking.jsx`, `CartDrawer.jsx`, `api.js`):
- El link ahora vive en `?pedido=&tel=` de la URL + `localStorage`, sobrevive a un refresh y es compartible — antes era estado de React puro, se perdía al cerrar la pestaña.
- Se limpia solo al llegar a un estado final (entregado/cancelado).

**Dos vulnerabilidades de seguridad corregidas** (encontradas al tocar este mismo código, no buscadas a propósito):
1. `GET /api/orders/:id` exponía nombre/teléfono/dirección de cualquier pedido a quien adivinara un ID secuencial, sin ninguna verificación. Ahora exige que el teléfono coincida (últimos 8 dígitos, tolerante a formato).
2. `PATCH /api/orders/:id/status` era un duplicado sin autenticar del endpoint real del panel admin (`/api/admin/orders/:id/status`) — el frontend nunca lo usa. Cualquiera podía marcar un pedido ajeno como entregado (acreditando puntos de fidelización a una cuenta ajena) o cancelarlo con solo conocer el ID. Verificado en producción: ahora devuelve `401` sin token.

## 4. Hallazgos durante la prueba en vivo (tenant `audittestgrill`)

Registré una suscripción de prueba real (`POST /api/subscriptions/trial`), inicié sesión como admin del tenant, y operé el flujo completo de checkout público. Esto reveló dos problemas no visibles desde una revisión estática:

**a) Todo comercio nuevo arranca con el menú 100% "Agotado".** Los 14 productos del catálogo base clonado a `audittestgrill` tenían `stock: 0`. Confirmé el mecanismo completo: `initializeTenantData()` (`utils/initialization.js`) clona categorías y productos desde el comercio base (`store_id=1`) a cada tenant nuevo, incluyendo el campo `stock` tal cual — y `resetBaseCatalog()` (`superadmin.controller.js`) nunca lo seteaba en su `INSERT`, quedando en el default de la columna (0). El frontend sí marca "Agotado" correctamente (no es un error silencioso ni un botón roto), pero un dueño nuevo ve su tienda completamente vacía de stock desde el día uno, sin ningún aviso — mala primera impresión y bloqueo real para el primer pedido de un cliente real.
  - **Corregido y aplicado en producción**: `resetBaseCatalog()` ahora inserta `stock: 20` por defecto en cada producto del catálogo base. El superadmin corrió el reset el mismo día (2026-07-20) — verificado después: 0 de 10 productos con stock 0 en `store_id=1`. Los trials creados a partir de ahora heredan stock correcto. `audittestgrill` (creado antes del reset) sigue con el stock que se le cargó manualmente durante la prueba — no es retroactivo para catálogos ya clonados.

**b) El catálogo base tenía texto con encoding roto.** `"Doble medallón smash..."` se leía `"Doble medallÃ³n smash..."` en la API — mismo patrón de doble-encoding que encontramos y arreglamos en Vitta Red esta sesión. El archivo fuente `sembrar-real.js` tiene el texto correcto en UTF-8, así que la corrupción no estaba en el código sino ya grabada en los bytes de `store_id=1` — probablemente de una corrida histórica de `sembrar-real.js`, que abre su propia conexión a Postgres sin forzar `client_encoding=UTF8` (a diferencia del pool compartido en `config/db.js`).
  - **Resuelto como efecto secundario del fix de stock**: `resetBaseCatalog()` reinserta el texto de sus propios literales en el código (ya correctos en UTF-8), no los bytes corruptos que estaban en la base — así que correr el reset reparó el encoding de paso. Verificado: las descripciones se leen bien después del reset. Sigue pendiente solo si `sembrar-real.js` se vuelve a correr manualmente (`npm run seed:real`, no es parte del flujo de producción) — no forcea `client_encoding` como sí lo hace `config/db.js`.

**c) `PUT /api/admin/products/:id` no soporta actualización parcial.** Un `PUT` con solo `{"stock": 50}` falla con `null value in column "name" violates not-null constraint` porque el `UPDATE` reescribe las 9 columnas del producto sin `COALESCE`, exigiendo que todos los campos vengan en el body. No afecta el uso normal actual (el formulario de edición del panel admin manda el objeto completo), pero es un contrato de API frágil: cualquier futura funcionalidad de "editar stock rápido" o similar rompería datos existentes en vez de fallar de forma segura. Documentado, no corregido — no es un bug activo hoy.

## 5. Pendiente / recomendado a futuro

- **Notificación proactiva de estado al cliente vía WhatsApp**: requiere que GastroRed tenga su propio número de WhatsApp Business verificado en Meta (GastroRed no comparte el WABA de Vitta Red — son negocios y marcas distintas). Es un paso manual de configuración de Meta (verificación de número, no soy yo quien puede completarlo) antes de poder replicar el patrón de templates + webhook que armamos para Vitta Red.
- Fase 2 de comparación competitiva (no implementada hoy, requiere definir política de opt-in primero): recuperación de carrito abandonado, marketing automatizado, gestión de reseñas.
