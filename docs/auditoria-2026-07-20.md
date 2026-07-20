# Auditoría GastroRed — 2026-07-20

Alcance: (1) integración de GastroRed al Ecosystem Overview (`programadorgs.com.ar/ops`), (2) comparación competitiva contra plataformas gastronómicas comparables, (3) implementación de las dos mejoras de mayor impacto detectadas, (4) verificación de punta a punta con una suscripción de prueba real (`audittestgrill`), incluyendo hallazgos encontrados durante esa prueba que no formaban parte del análisis original.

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
  - **Corregido**: `resetBaseCatalog()` ahora inserta `stock: 20` por defecto en cada producto del catálogo base. Esto arregla todos los trials creados a partir de la próxima vez que un superadmin re-corra el reset del catálogo base.
  - **Pendiente**: el comercio base (`store_id=1`) actualmente en producción sigue con stock 0 en sus productos — hace falta que un superadmin ejecute el reset del catálogo base (`POST /api/superadmin/reset-base-catalog` o el botón equivalente en el panel) una vez, para que los *próximos* trials nazcan con stock correcto. Los tenants ya creados con stock 0 necesitan que su dueño cargue stock manualmente (no es retroactivo).

**b) El catálogo base tiene texto con encoding roto.** `"Doble medallón smash..."` se lee `"Doble medallÃ³n smash..."` en la API — mismo patrón de doble-encoding que encontramos y arreglamos en Vitta Red esta sesión. Confirmé que el archivo fuente `sembrar-real.js` tiene el texto correctamente en UTF-8 ("medallón", "CLÁSICO"), así que la corrupción no está en el código fuente sino ya grabada en los bytes de `store_id=1` en la base de datos — probablemente de una corrida histórica de `sembrar-real.js`, que abre su propia conexión a Postgres sin forzar `client_encoding=UTF8` (a diferencia del pool compartido en `config/db.js`, que sí lo hace en cada conexión). Como `initializeTenantData()` clona este texto tal cual, **todo trial nuevo hereda la corrupción**.
  - **No corregido todavía**: reparar bytes ya corruptos en producción sin criterio claro de qué transformación exacta se aplicó es arriesgado (podría empeorar el texto en vez de arreglarlo). Recomiendo: re-cargar manualmente el texto correcto de `sembrar-real.js` en los productos de `store_id=1` (con un `UPDATE` puntual usando el texto ya verificado como correcto en el archivo fuente), y separadamente decidir si vale la pena arreglar la conexión propia de `sembrar-real.js` (agregar el mismo `client_encoding` fix) dado que no es parte del flujo de producción activo — es un script manual de desarrollo (`npm run seed:real`).

**c) `PUT /api/admin/products/:id` no soporta actualización parcial.** Un `PUT` con solo `{"stock": 50}` falla con `null value in column "name" violates not-null constraint` porque el `UPDATE` reescribe las 9 columnas del producto sin `COALESCE`, exigiendo que todos los campos vengan en el body. No afecta el uso normal actual (el formulario de edición del panel admin manda el objeto completo), pero es un contrato de API frágil: cualquier futura funcionalidad de "editar stock rápido" o similar rompería datos existentes en vez de fallar de forma segura. Documentado, no corregido — no es un bug activo hoy.

## 5. Pendiente / recomendado a futuro

- **Notificación proactiva de estado al cliente vía WhatsApp**: requiere que GastroRed tenga su propio número de WhatsApp Business verificado en Meta (GastroRed no comparte el WABA de Vitta Red — son negocios y marcas distintas). Es un paso manual de configuración de Meta (verificación de número, no soy yo quien puede completarlo) antes de poder replicar el patrón de templates + webhook que armamos para Vitta Red.
- **Reparar datos**: correr el reset del catálogo base en superadmin (aplica el fix de stock), y reparar el texto corrupto de `store_id=1` con el contenido correcto de `sembrar-real.js`.
- Fase 2 de comparación competitiva (no implementada hoy, requiere definir política de opt-in primero): recuperación de carrito abandonado, marketing automatizado, gestión de reseñas.
