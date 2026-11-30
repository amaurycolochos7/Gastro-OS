# 02 — Inventario completo de rutas

> Commit auditado: `f27d3d1`. Fuente: sistema de archivos del App Router (`src/app/**/page.tsx`, `route.ts`, `manifest.ts`, `public/`), `middleware.ts`, enlaces y redirecciones extraídos del código. Versión legible por máquina: `inventario-rutas.json`.

**Totales:** 31 rutas de interfaz (30 `page.tsx` + `/auth/callback`), 21 endpoints API (ver `14-INVENTARIO-API.md`), 6 recursos de metadatos/estáticos.

**Leyenda de estado:** *Funcional (verificado)* = comprobado en ejecución local; *Sin verificar visualmente* = requiere sesión real, analizado solo por código; *Huérfana* = sin enlaces entrantes; *Rota* = defecto comprobado.

## Clasificación rápida

| Tipo | Rutas |
|---|---|
| Públicas | /login, /register, /register/verify, /forgot-password, /auth/callback, / (redirige) |
| Autenticación (requieren sesión especial) | /reset-password, /onboarding |
| Legales | /terms (debería ser pública y no lo es), /terms/accept |
| Estado de cuenta | /account/blocked, /account/suspended, /billing/upgrade |
| Privadas del negocio (/dashboard) | 16 páginas |
| Administración de plataforma | /admin, /admin/businesses |
| Protegidas por rol en la propia página | /dashboard/audit (OWNER/ADMIN), /dashboard/settings/team, /business, /whatsapp (OWNER), /printing (edición OWNER/ADMIN), /admin/* (is_admin) |
| Protegidas solo por el menú (sin guarda en la página) | /dashboard/pos, /orders, /analytics, /kitchen, /cash, /menu, /menu/recipes, /inventory, /reports, /settings/plan |
| Dinámicas / con parámetro | /dashboard/menu/recipes?product=ID (procesado), /dashboard/orders?open=ID (ignorado) |
| Huérfanas (sin enlace entrante) | /dashboard/reports, /dashboard/menu/recipes |
| Ocultas del menú pero enlazadas | /dashboard/settings/plan (cabecera de cuenta y banner), /reset-password (correo) |
| Redirecciones | /, /admin, /auth/callback + 7 redirecciones del layout del dashboard |
| Páginas de error | No existen (`error.tsx`/`not-found.tsx` ausentes); se usan las de Next |
| Obsoletas / restos | /api/test-inventory (endpoint de prueba), public/{file,globe,next,vercel,window}.svg |

## Tabla por ruta

| ID | Ruta | Página | Archivo | Módulo | Función | Acceso | Layout | Componentes | Navegación | Estado | Diseño actual | Dependencias |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| R01 | `/` | Raíz (redirección) | `src/app/page.tsx` | Núcleo | Redirige a /dashboard con sesión o a /login sin sesión | Público (redirige) | Root layout | — | Entrada directa / dominio | Funcional (verificado en ejecución: 307 → /login) | Sin interfaz | supabase.auth.getUser |
| R02 | `/login` | Iniciar sesión | `src/app/(auth)/login/page.tsx` | Autenticación | Login con email/contraseña y Google OAuth | Público | AuthHeroLayout (split hero + formulario) | AuthHeroLayout, GoogleSignInButton | Redirección por middleware; enlaces desde verify, forgot-password, register | Funcional (verificado visualmente) | Split: imagen hero a la izquierda con 4 viñetas, tarjeta con botón Google, divisor, email/contraseña con iconos, mostrar/ocultar contraseña | supabase.auth.signInWithPassword, OAuth Google → /auth/callback |
| R03 | `/register` | Registro | `src/app/(auth)/register/page.tsx` | Autenticación | Alta de cuenta con email, contraseña, confirmación y aceptación de términos | Público | AuthHeroLayout (split hero + formulario) | AuthHeroLayout, GoogleSignInButton | Desde /login ("Crear cuenta gratis") | Funcional con defecto: el enlace a /terms redirige a /login sin sesión (verificado en ejecución) | Mismo split que login; requisitos de contraseña en vivo; checkbox de términos | supabase.auth.signUp, profiles(upsert) |
| R04 | `/register/verify` | Verifica tu correo | `src/app/(auth)/register/verify/page.tsx` | Autenticación | Aviso para confirmar correo | Público | Tarjeta centrada (auth-page) | — | router.push tras registro | Funcional (verificado visualmente) | Tarjeta centrada con estilos en línea (5 style={{}}) | — |
| R05 | `/forgot-password` | Recuperar contraseña | `src/app/(auth)/forgot-password/page.tsx` | Autenticación | Envía correo de restablecimiento | Público | AuthHeroLayout (split hero + formulario) | AuthHeroLayout | Enlace en /login | Funcional (verificado visualmente) | Split; formulario de un campo; estado "Revisa tu correo" | supabase.auth.resetPasswordForEmail → /auth/callback?next=/reset-password |
| R06 | `/reset-password` | Nueva contraseña | `src/app/(auth)/reset-password/page.tsx` | Autenticación | Define nueva contraseña tras el enlace del correo | Requiere sesión de recuperación (no está en publicPaths) | AuthHeroLayout (split hero + formulario) | AuthHeroLayout | Solo desde el correo (vía /auth/callback) | Sin verificar visualmente (sin sesión redirige a /login) | Split; dos campos con requisitos; estado de éxito | supabase.auth.updateUser |
| R07 | `/auth/callback` | Callback OAuth/correo (route handler) | `src/app/auth/callback/route.ts` | Autenticación | Intercambia el código por sesión y redirige a next, /admin u /onboarding | Público | Sin interfaz | — | Desde Google OAuth y enlaces de correo | Funcional (sin código → /login?error=auth_callback_error, verificado) | Sin interfaz | exchangeCodeForSession, rpc is_admin |
| R08 | `/onboarding` | Alta del negocio | `src/app/(auth)/onboarding/page.tsx` | Autenticación / Negocio | Asistente de 3 pasos: modo de operación, nombre, tipo de comida | Usuario autenticado sin membresía | Tarjeta centrada (auth-page / auth-card) | — | Redirección desde /dashboard sin membresía y desde /auth/callback | Sin verificar visualmente (requiere sesión) | Tarjeta con pasos; 7 botones de opción; 9 estilos en línea | rpc is_user_blocked, rpc create_business_and_owner_membership |
| R09 | `/terms` | Términos y condiciones | `src/app/terms/page.tsx` | Legal | Texto legal de 10 secciones | En la práctica requiere sesión (middleware); debería ser público | Página independiente con estilos en línea | — | Enlace en /register (target _blank) y en /terms/accept | Rota para usuarios sin sesión (307 → /login, verificado en ejecución) | Documento con estilos en línea (6) y 5 colores hex | — |
| R10 | `/terms/accept` | Aceptar términos | `src/app/terms/accept/page.tsx` | Legal | Registra aceptación de la versión vigente (v2026-02-12) | Usuario autenticado | Página independiente con estilos en línea | — | Redirección desde /dashboard/layout si falta aceptación | Sin verificar visualmente (requiere sesión) | Tarjeta con estilos en línea (8) y 10 colores hex | profiles(select/upsert) |
| R11 | `/account/blocked` | Cuenta eliminada | `src/app/account/blocked/page.tsx` | Cuenta / Suscripción | Informa que el negocio fue eliminado | Usuario autenticado con negocio eliminado | Pantalla completa (objeto styles en línea) | — | Redirección desde layout, onboarding y SubscriptionGuard | Sin verificar visualmente | Objeto `styles` JS con 14 colores hex | supabase.auth.signOut |
| R12 | `/account/suspended` | Cuenta suspendida | `src/app/account/suspended/page.tsx` | Cuenta / Suscripción | Informa suspensión; sondea cada N s si se reactiva | Usuario autenticado con negocio suspendido | Pantalla completa con <style jsx> | — | Redirección desde layout y SubscriptionGuard | Sin verificar visualmente | Fondo con "fake dashboard" difuminado y tarjeta central; styled-jsx con 20 colores hex | rpc get_subscription_status, business_memberships, businesses |
| R13 | `/billing/upgrade` | Plan vencido / elegir plan | `src/app/billing/upgrade/page.tsx` | Cuenta / Suscripción | Muestra planes cuando la suscripción no está activa; sondea reactivación | Usuario autenticado sin suscripción activa | Pantalla completa con <style jsx> | — | Redirección desde layout y SubscriptionGuard | Sin verificar visualmente | Tarjetas de plan; 46 colores hex en styled-jsx; color de acento #6c5ce7 (paleta admin) | plans, rpc get_subscription_status |
| R14 | `/admin` | Admin (redirección) | `src/app/admin/page.tsx` | Administración de plataforma | Redirige a /admin/businesses | Admin de plataforma (rpc is_admin) | Admin shell | — | Desde /auth/callback y /dashboard/layout para admins | Sin verificar visualmente | Sin interfaz | — |
| R15 | `/admin/businesses` | Negocios (admin) | `src/app/admin/businesses/page.tsx` | Administración de plataforma | Lista, filtra, exporta CSV y gestiona planes, trials, suspensión, borrado y restauración de negocios | Admin de plataforma | Admin shell (header superior, admin.css) | AdminLogoutButton, drawer de detalle (5 pestañas), modales de acción | Header admin | Sin verificar visualmente | Tarjetas de negocio + barra de búsqueda/filtros + drawer lateral con pestañas; paleta propia #6c5ce7 | 11 RPC admin_*, plans |
| R16 | `/dashboard` | Inicio | `src/app/dashboard/page.tsx` | Dashboard | KPIs del día: ventas hoy, ventas del turno, ticket promedio, estado de caja; banner de plan (dueño) | Todos los roles | Dashboard shell (Sidebar 60px + main.main-content) | Sidebar, SubscriptionGuard, UpdateFlyer | Menú "Inicio"; destino tras login | Sin verificar visualmente | 4 tarjetas KPI con icono; banner de plan enlazado a /dashboard/settings/plan; esqueletos de carga | subscriptions, cash_registers, payments, orders |
| R17 | `/dashboard/pos` | Punto de venta | `src/app/dashboard/pos/page.tsx` | Ventas / POS | Catálogo → orden → cuentas abiertas; cobro, cocina, entregas, reimpresión | order:create (OWNER, ADMIN, CASHIER) | Dashboard shell (Sidebar 60px + main.main-content) + rejilla de 3 columnas | TicketPreview, modal personalizar, modal cobro (pay-*), modal venta completada (done-*), modal límite, modal cancelar orden, toast, pestañas móviles | Menú "Punto de Venta" | Sin verificar visualmente con sesión (maquetas con CSS real verificadas en sesiones previas) | Rejilla 1fr/400/280 en tablet; categorías → productos; panel de orden con encabezado de 3 filas; tarjetas de cuentas abiertas con SLA | orders, order_items, payments, products, categories, cash_registers, rpc get_next_folio, /api/print/*, Realtime |
| R18 | `/dashboard/orders` | Órdenes | `src/app/dashboard/orders/page.tsx` | Ventas / Órdenes | Últimas 50 órdenes; detalle; cancelar, anular pago (void), reembolsar, reimprimir | order:create; acciones por permiso | Dashboard shell (Sidebar 60px + main.main-content) | modal detalle, modal cancelar, modal void, modal refund, TicketPreview (vía impresión) | Menú "Ordenes"; enlace "Ver orden en detalle" del POS (parámetro ?open= ignorado) | Funcional con defecto: deep link ?open= no se procesa (inspección de código) | Lista que reutiliza clases de productos (.product-list/.product-info); sin búsqueda, filtros ni paginación | orders, order_items, payments, rpc cancel_order/void_payment/refund_payment, /api/print |
| R19 | `/dashboard/analytics` | Analítica de ventas | `src/app/dashboard/analytics/page.tsx` | Reportes | Ingresos del mes y ventas por producto | report:sales (OWNER, ADMIN) en menú; sin guarda en la página | Dashboard shell (Sidebar 60px + main.main-content) | — | Menú "Analítica" | Sin verificar visualmente | 3 tarjetas resumen con iconos de texto ($, #, *); tabla con medallas top 3 | payments, order_items |
| R20 | `/dashboard/kitchen` | Cocina (KDS) | `src/app/dashboard/kitchen/page.tsx` | Cocina | Tablero de comandas en tiempo real con sonido | order:change_status (OWNER, ADMIN, KITCHEN) y negocio con cocina activada | Dashboard shell (Sidebar 60px + main.main-content) (contenido a 100vh con estilos en línea) | — | Menú "Cocina" (solo si kitchen_enabled) | Rota en iPad iOS 12: new AudioContext() sin webkitAudioContext (inspección de código) | 21 estilos en línea y 22 colores hex; header propio; tarjetas de comanda | orders(select/update), Realtime, setInterval polling, AudioContext |
| R21 | `/dashboard/cash` | Caja | `src/app/dashboard/cash/page.tsx` | Caja | Apertura de turno, balance, entradas/salidas, historial y corte en 3 pasos | cash_register:open (OWNER, ADMIN, CASHIER) | Dashboard shell (Sidebar 60px + main.main-content) | CashClosingPreview, asistente de cierre (cw-*), modal éxito, modal detalle de movimiento | Menú "Caja"; botón "Ir a Caja" del POS sin turno | Sin verificar visualmente | Tarjeta de apertura; balance grande; 3 KPI; formulario de movimiento; lista; asistente Resumen/Arqueo/Cierre | cash_registers, cash_movements, payments, rpc get_cash_register_summary, rpc close_cash_register, window.print |
| R22 | `/dashboard/menu` | Menú (productos y categorías) | `src/app/dashboard/menu/page.tsx` | Catálogo | CRUD de productos y alta/borrado de categorías; vínculo con inventario | product:create (OWNER, ADMIN) en menú; sin guarda en la página | Dashboard shell (Sidebar 60px + main.main-content) | menu-modal producto, menu-modal categoría, modal límite | Menú "Menu" | Sin verificar visualmente | Header con 2 acciones; chips de filtro por categoría; filas de producto con avatar, precio y acciones; modales propios (.menu-modal) | products, categories, inventory_items, lib/limits |
| R23 | `/dashboard/menu/recipes` | Recetas | `src/app/dashboard/menu/recipes/page.tsx` | Catálogo / Inventario | Ingredientes por producto (?product=ID preselecciona) | Sin guarda en la página; RLS | Dashboard shell (Sidebar 60px + main.main-content) | modal agregar ingrediente | Ninguna: página huérfana (no hay enlaces entrantes) | Huérfana — sin verificar visualmente | Dos columnas: lista de productos / detalle de receta | products, inventory_items, product_recipes |
| R24 | `/dashboard/inventory` | Inventario | `src/app/dashboard/inventory/page.tsx` | Inventario | Ítems con stock, alta, entrada/salida/ajuste/merma | inventory:adjust (OWNER, ADMIN, INVENTORY) en menú; sin guarda en la página | Dashboard shell (Sidebar 60px + main.main-content) | NewItemModal, MovementModal | Menú "Inventario" | Sin verificar visualmente | Tarjetas de ítem con stock y 4 acciones; sin búsqueda ni filtros | inventory_items (update directo de stock desde el cliente), inventory_movements (insert separado; no atómico), NOTA: no usa rpc apply_inventory_movement (solo la usa /api/test-inventory) |
| R25 | `/dashboard/reports` | Reportes | `src/app/dashboard/reports/page.tsx` | Reportes | Últimos 7 días: ingresos, gastos, utilidad, ticket promedio, ventas por día, top 10 | Sin guarda en la página | Dashboard shell (Sidebar 60px + main.main-content) | — | Ninguna: página huérfana (no aparece en el menú) | Huérfana; "Gastos" siempre vacío salvo carga directa en BD (nadie escribe en expenses) | 4 tarjetas; barras CSS por día; listas; 11 estilos en línea | payments, expenses, order_items, orders |
| R26 | `/dashboard/audit` | Registro de auditoría | `src/app/dashboard/audit/page.tsx` | Auditoría | Bitácora paginada con filtros (acción, entidad, periodo) y detalle | Página: OWNER y ADMIN; menú: solo OWNER (inconsistencia) | Dashboard shell (Sidebar 60px + main.main-content) | modal detalle de registro | Menú "Auditoría" | Sin verificar visualmente | Tabla en escritorio y lista en móvil; badges de acción; paginación | audit_logs |
| R27 | `/dashboard/settings/team` | Mi equipo | `src/app/dashboard/settings/team/page.tsx` | Usuarios y roles | Lista de miembros, alta de empleado, cambio de rol, activar/desactivar | OWNER | Dashboard shell (Sidebar 60px + main.main-content) | modal agregar empleado, modal cambiar rol, modal límite | Menú "Equipo" | Sin verificar visualmente | Tabla Persona/Rol/Estado/Acciones con avatar y badges | business_memberships, /api/team/create-member, lib/limits |
| R28 | `/dashboard/settings/whatsapp` | WhatsApp | `src/app/dashboard/settings/whatsapp/page.tsx` | Notificaciones | Vincular número, prueba, avisos automáticos con plantillas editables, historial | OWNER | Dashboard shell (Sidebar 60px + main.main-content) | WaPair (código, guía con teléfono simulado), Switch | Menú "WhatsApp" | Sin verificar visualmente | CSS Module propio; tarjetas; burbuja de vista previa; tabla de historial | wa_settings, wa_outbox, /api/whatsapp/* |
| R29 | `/dashboard/settings/printing` | Impresión | `src/app/dashboard/settings/printing/page.tsx` | Impresión | Estado del agente, clave, descarga, diseño del ticket con vista previa, cola de tickets | Menú: OWNER; edición en página: OWNER y ADMIN (inconsistencia) | Dashboard shell (Sidebar 60px + main.main-content) | vista previa de ticket <pre> | Menú "Impresión" | Sin verificar visualmente | CSS Module propio; formulario + papel simulado; tabla de trabajos | /api/print/settings, /api/print/jobs, /api/print/sample, /api/print/agent-key, /api/print/test |
| R30 | `/dashboard/settings/business` | Configuración del negocio | `src/app/dashboard/settings/business/page.tsx` | Configuración | Activar cocina y overrides de permisos del equipo | OWNER | Dashboard shell (Sidebar 60px + main.main-content) | — | Menú "Configuración" | Sin verificar visualmente | Dos tarjetas con toggles; reutiliza .team-page | businesses, rpc set_kitchen_enabled, rpc set_permission_override |
| R31 | `/dashboard/settings/plan` | Mi plan | `src/app/dashboard/settings/plan/page.tsx` | Cuenta / Suscripción | Plan actual, fechas, avisos y uso de límites | Todos los roles (sin guarda) | Dashboard shell (Sidebar 60px + main.main-content) | — | Cabecera de cuenta del Sidebar y banner del inicio (no está en NAV_ITEMS) | Sin verificar visualmente | Tarjeta de plan + barras de uso | subscriptions, products, payments, business_memberships |

## Datos extraídos del código por ruta

| ID | Ruta | Líneas | Client | Tablas (operaciones) | RPC | API | Modales | Inputs | Botones | Estilos en línea | Hex en TSX |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R01 | `/` | 14 | no | — | — | — | 0 | 0 | 0 | 0 | 0 |
| R02 | `/login` | 140 | sí | — | — | — | 0 | 2 | 2 | 0 | 0 |
| R03 | `/register` | 248 | sí | profiles(upsert) | — | — | 0 | 4 | 3 | 6 | 2 |
| R04 | `/register/verify` | 40 | no | — | — | — | 0 | 0 | 0 | 5 | 0 |
| R05 | `/forgot-password` | 109 | sí | — | — | — | 0 | 1 | 1 | 2 | 0 |
| R06 | `/reset-password` | 176 | sí | — | — | — | 0 | 2 | 2 | 2 | 0 |
| R07 | `/auth/callback` | 44 | no | — | is_admin | — | 0 | 0 | 0 | 0 | 0 |
| R08 | `/onboarding` | 258 | sí | — | is_user_blocked, create_business_and_owner_membership | — | 0 | 1 | 7 | 9 | 0 |
| R09 | `/terms` | 129 | no | — | — | — | 0 | 0 | 0 | 6 | 5 |
| R10 | `/terms/accept` | 164 | sí | profiles(select/upsert) | — | — | 0 | 0 | 1 | 8 | 10 |
| R11 | `/account/blocked` | 135 | sí | — | — | — | 0 | 0 | 1 | 0 | 14 |
| R12 | `/account/suspended` | 319 | sí | business_memberships(select), businesses(select) | get_subscription_status | — | 0 | 0 | 1 | 0 | 20 |
| R13 | `/billing/upgrade` | 645 | sí | plans(select), business_memberships(select), businesses(select) | get_subscription_status | — | 0 | 0 | 1 | 2 | 46 |
| R14 | `/admin` | 6 | no | — | — | — | 0 | 0 | 0 | 0 | 0 |
| R15 | `/admin/businesses` | 1758 | sí | plans(select) | admin_list_businesses, admin_get_business_detail, admin_cancel_scheduled_change, admin_assign_plan, admin_unassign_plan, admin_extend_trial, admin_suspend_business, admin_unsuspend_business, admin_schedule_plan_change, admin_delete_business, admin_restore_business | — | 0 | 10 | 25 | 28 | 43 |
| R16 | `/dashboard` | 317 | sí | subscriptions(select), cash_registers(select), payments(select), orders(select) | — | — | 0 | 0 | 0 | 0 | 0 |
| R17 | `/dashboard/pos` | 1666 | sí | business_memberships(select), businesses(select), cash_registers(select), categories(select), products(select), orders(select/update/insert), order_items(insert/select), payments(select/insert) | get_next_folio | — | 5 | 11 | 43 | 23 | 12 |
| R18 | `/dashboard/orders` | 676 | sí | cash_registers(select), businesses(select), orders(select), order_items(select), payments(select) | cancel_order, void_payment, refund_payment | — | 4 | 3 | 14 | 26 | 0 |
| R19 | `/dashboard/analytics` | 198 | sí | payments(select), order_items(select) | — | — | 0 | 0 | 1 | 5 | 0 |
| R20 | `/dashboard/kitchen` | 443 | sí | orders(select/update) | — | — | 0 | 0 | 2 | 21 | 22 |
| R21 | `/dashboard/cash` | 879 | sí | businesses(select), cash_registers(select/insert), cash_movements(select/insert), payments(select) | get_cash_register_summary, close_cash_register | — | 3 | 6 | 14 | 3 | 0 |
| R22 | `/dashboard/menu` | 640 | sí | categories(select/insert/delete), products(select/update/insert), inventory_items(select) | — | — | 3 | 6 | 19 | 1 | 0 |
| R23 | `/dashboard/menu/recipes` | 341 | sí | products(select), inventory_items(select), product_recipes(select/insert/delete/update) | — | — | 1 | 3 | 7 | 0 | 0 |
| R24 | `/dashboard/inventory` | 511 | sí | inventory_items(select/update/insert), inventory_movements(insert) | — | — | 2 | 9 | 11 | 1 | 0 |
| R25 | `/dashboard/reports` | 364 | sí | payments(select), expenses(select), order_items(select), orders(select) | — | — | 0 | 0 | 0 | 11 | 9 |
| R26 | `/dashboard/audit` | 327 | sí | audit_logs(select) | — | — | 1 | 3 | 4 | 4 | 0 |
| R27 | `/dashboard/settings/team` | 559 | sí | business_memberships(select/update) | — | /api/team/create-member | 3 | 6 | 11 | 1 | 0 |
| R28 | `/dashboard/settings/whatsapp` | 398 | sí | wa_settings(select/upsert), wa_outbox(select) | — | /api/whatsapp/status, /api/whatsapp/pair, /api/whatsapp/test, /api/whatsapp/logout, /api/whatsapp/retry | 0 | 3 | 7 | 8 | 0 |
| R29 | `/dashboard/settings/printing` | 382 | sí | — | — | /api/print/settings, /api/print/jobs, /api/print/sample | 0 | 10 | 9 | 8 | 0 |
| R30 | `/dashboard/settings/business` | 202 | sí | businesses(select) | set_kitchen_enabled, set_permission_override | — | 0 | 4 | 0 | 3 | 0 |
| R31 | `/dashboard/settings/plan` | 356 | sí | business_memberships(select), businesses(select), products(select), payments(select), subscriptions(select) | — | — | 0 | 0 | 0 | 5 | 3 |

## Redireccionamientos automáticos

| Origen | Condición | Destino | Archivo |
|---|---|---|---|
| Cualquier ruta no pública | Sin sesión | /login | `src/lib/supabase/middleware.ts` |
| / | Con / sin sesión | /dashboard / /login | `src/app/page.tsx` |
| /dashboard/* | Sin usuario | /login | `src/app/dashboard/layout.tsx` |
| /dashboard/* | Términos no aceptados o versión distinta | /terms/accept | idem |
| /dashboard/* | Sin membresía y es admin | /admin | idem |
| /dashboard/* | Sin membresía | /onboarding | idem |
| /dashboard/* | Negocio con deleted_at | /account/blocked | idem |
| /dashboard/* | Suscripción suspended | /account/suspended | idem |
| /dashboard/* | Suscripción inactiva | /billing/upgrade | idem |
| /dashboard/* (cliente, cada 60 s) | Negocio eliminado / suscripción inactiva | /account/blocked, /account/suspended, /billing/upgrade | `SubscriptionGuard.tsx` |
| /admin/* | Sin usuario / no admin | /login / /dashboard | `src/app/admin/layout.tsx` |
| /admin | Siempre | /admin/businesses | `src/app/admin/page.tsx` |
| /auth/callback | next= / admin / resto / error | next, /admin, /onboarding, /login?error=auth_callback_error | `src/app/auth/callback/route.ts` |
| /onboarding | Usuario bloqueado | /account/blocked | `(auth)/onboarding/page.tsx` |
| /account/suspended, /billing/upgrade | Reactivación detectada por sondeo | /dashboard | páginas respectivas |

## Recursos de metadatos y estáticos

| Ruta | Archivo | Tipo | Nota |
|---|---|---|---|
| `/manifest.webmanifest` | `src/app/manifest.ts` | metadata | PWA; excluida del middleware |
| `/icon.png` | `src/app/icon.png` | metadata |  |
| `/apple-icon.png` | `src/app/apple-icon.png` | metadata |  |
| `/descargas/GastroOS-Impresion.zip` | `public/descargas/GastroOS-Impresion.zip` | estático | Agente de impresión |
| `/login-hero.png` | `public/login-hero.png` | estático |  |
| `/file.svg, /globe.svg, /next.svg, /vercel.svg, /window.svg` | `public/*.svg` | estático obsoleto | Restos de la plantilla de Next; 0 referencias en src |

## Verificación en ejecución (servidor local, sin sesión, Supabase ficticio)

| Ruta | Respuesta |
|---|---|
| / | 307 → /login |
| /login, /register, /register/verify, /forgot-password | 200 |
| /reset-password, /terms, /terms/accept, /onboarding, /dashboard/*, /admin/*, /account/*, /billing/upgrade | 307 → /login |
| /ruta-que-no-existe | 307 → /login (no hay 404 para visitantes) |
| /manifest.webmanifest | 200 |
| /auth/callback (sin código) | 307 → /login?error=auth_callback_error |
| /api/test-inventory, /api/print/settings, /api/print-agent/poll, /api/whatsapp/status | 401 sin credenciales |
