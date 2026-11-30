# 04 — Inventario de módulos y funcionalidades

> Commit `f27d3d1`. Un módulo se considera **existente** solo si hay interfaz o lógica real en `src/`. La lista orientativa del encargo se contrastó una por una (§2).

## 1. Módulos existentes

| # | Módulo | Páginas | Funciones reales | Componentes / modales | Datos (tablas · RPC · API) | Relación con otros módulos |
|---|---|---|---|---|---|---|
| M1 | **Autenticación y alta** | /login, /register, /register/verify, /forgot-password, /reset-password, /auth/callback, /onboarding | Login correo/Google, registro con requisitos de contraseña, verificación de correo, recuperación, asistente de alta del negocio (modo restaurante/mostrador, nombre, tipo de comida) | AuthHeroLayout, GoogleSignInButton | profiles · is_user_blocked, create_business_and_owner_membership, is_admin | Crea el negocio y la membresía OWNER que usan todos los demás |
| M2 | **Legal** | /terms, /terms/accept | Texto de términos y aceptación versionada (v2026-02-12) | — | profiles | Bloquea el dashboard hasta aceptar |
| M3 | **Suscripción / plan** | /dashboard/settings/plan, /billing/upgrade, /account/suspended, /account/blocked | Ver plan, fechas, límites de uso; pantallas de bloqueo; sondeo de reactivación | SubscriptionGuard, banner de plan del Inicio, modales "Límite alcanzado" (POS, Menú, Equipo) | subscriptions, plans, businesses · get_subscription_status · `lib/limits.ts` | Limita productos, ventas/día y usuarios |
| M4 | **Inicio (dashboard)** | /dashboard | KPIs: ventas hoy, ventas del turno, ticket promedio, estado de caja | UpdateFlyer (novedades) | subscriptions, cash_registers, payments, orders | Lee datos de Ventas y Caja |
| M5 | **Punto de venta** | /dashboard/pos | Catálogo por categoría, orden con notas y cantidades, cliente/mesa, WhatsApp, tipo de servicio (aquí/llevar/domicilio), entrega (dirección, referencia, "paga con" y cambio), enviar a cocina / guardar cuenta, cuentas abiertas con SLA, retomar, finalizar, "ya salió", cobrar (efectivo/tarjeta/transferencia, descuento con motivo), cancelar con motivo, imprimir/reimprimir, realtime | Modal personalizar producto, modal cobro (`pay-*`), modal venta completada (`done-*`), modal límite, modal cancelar, toast, TicketPreview, pestañas móviles | orders, order_items, payments, products, categories, cash_registers, businesses · get_next_folio · /api/print/* · Realtime | Requiere Caja abierta; alimenta Órdenes, Cocina, Inicio, Analítica, Reportes, Impresión y WhatsApp |
| M6 | **Órdenes** | /dashboard/orders | Últimas 50 órdenes, detalle con productos y pagos, cancelar (motivo), anular pago (void), reembolso (refund), reimprimir | 4 modales (detalle, cancelar, void, refund) | orders, order_items, payments, cash_registers, businesses · cancel_order, void_payment, refund_payment | Consume ventas del POS; afecta Caja |
| M7 | **Cocina (KDS)** | /dashboard/kitchen | Comandas abiertas en tiempo real, cambio de estado, alerta sonora | — (todo en línea) | orders · Realtime · polling 10 s | Recibe del POS; visible si `kitchen_enabled` |
| M8 | **Caja** | /dashboard/cash | Abrir turno con fondo, balance, entradas/salidas con motivo, historial, cierre en 3 pasos (Resumen / Arqueo / Cierre) con diferencia, fondo para siguiente turno, notas obligatorias si hay diferencia, impresión del corte | Asistente `cw-*`, modal éxito, modal detalle de movimiento, CashClosingPreview | cash_registers, cash_movements, payments, businesses · get_cash_register_summary, close_cash_register | Bloquea el cobro del POS si no hay turno |
| M9 | **Catálogo (Menú)** | /dashboard/menu | CRUD de productos (nombre, precio, categoría, inventario vinculado, activo/inactivo), alta y borrado de categorías, filtro por categoría | `menu-modal` producto, `menu-modal` categoría, modal límite | products, categories, inventory_items | Alimenta POS; vincula Inventario |
| M10 | **Recetas** | /dashboard/menu/recipes | Ingredientes por producto con cantidad por unidad | Modal agregar ingrediente | products, inventory_items, product_recipes | Une Catálogo e Inventario. **Sin enlace de entrada** |
| M11 | **Inventario** | /dashboard/inventory | Ítems (categoría, unidad, stock inicial/mínimo, modo auto), entrada, salida, ajuste, merma, desactivar | NewItemModal, MovementModal | inventory_items (update directo), inventory_movements | Descuento automático al cobrar (según vínculo del Menú) |
| M12 | **Reportes y analítica** | /dashboard/analytics, /dashboard/reports | Analítica: ingresos del mes, productos vendidos, ranking por producto. Reportes: 7 días, ingresos, gastos, utilidad, ticket promedio, ventas por día (barras), gastos por categoría, top 10 | — | payments, order_items, orders, expenses | Lee Ventas. **Reportes es huérfana**; "Gastos" no tiene interfaz de captura |
| M13 | **Auditoría** | /dashboard/audit | Bitácora con filtros (acción, entidad, periodo) y paginación, detalle con metadatos JSON | Modal detalle | audit_logs | Registra acciones de los demás módulos (escritas por triggers/RPC) |
| M14 | **Equipo (usuarios y roles)** | /dashboard/settings/team | Lista de miembros, alta de empleado (nombre, email o teléfono, contraseña, rol), cambio de rol, activar/desactivar | Modales agregar, cambiar rol, límite | business_memberships · /api/team/create-member | Define roles usados por permisos y menú |
| M15 | **Configuración del negocio** | /dashboard/settings/business | Activar/desactivar cocina; overrides de permisos del equipo (3 toggles) | — | businesses · set_kitchen_enabled, set_permission_override | Afecta menú (Cocina) y permisos |
| M16 | **Impresión** | /dashboard/settings/printing | Estado del agente, generar/revocar clave, descargar programa, prueba, diseño del ticket (nombre, 2.ª línea, dirección, teléfono, papel 80/58 mm, mensaje, copias, auto-imprimir, mostrar cliente, acentos) con vista previa, cola con cancelar/reimprimir | Vista previa `<pre>` | /api/print/* · print_settings, print_jobs, print_agents (vía API) | POS y Órdenes encolan tickets |
| M17 | **WhatsApp (notificaciones)** | /dashboard/settings/whatsapp | Vincular número (código), mensaje de prueba, desvincular, activar avisos por tipo, editar plantillas con variables y vista previa, historial con reintento | WaPair (guía con teléfono simulado), Switch | wa_settings, wa_outbox · /api/whatsapp/* | POS manda avisos si la orden trae teléfono |
| M18 | **Administración de plataforma** | /admin, /admin/businesses | Buscar/filtrar/ordenar negocios, exportar CSV, detalle en drawer (suscripción, límites, actividad, operación, acciones), asignar/cambiar/programar plan, extender trial, suspender/reactivar, eliminar/restaurar | Drawer de 5 pestañas, modales de acción, toast | plans · 11 RPC `admin_*` | Gobierna suscripciones de todos los negocios |
| M19 | **Núcleo de app** | layout raíz, middleware, manifest, polyfills | PWA, pantalla completa, compatibilidad iOS 12, verificación de sesión | Sidebar, FullscreenButton, DashboardLoading | — | Transversal |

## 2. Contraste con la lista orientativa

| Módulo solicitado | ¿Existe? | Evidencia / comentario |
|---|---|---|
| Dashboard | Sí | M4 |
| Punto de venta | Sí | M5 |
| Ventas | Parcial | No hay pantalla "Ventas"; las ventas son órdenes pagadas (M6) |
| Cotizaciones | **No** | Sin tablas ni pantallas |
| Compras | **No** (solo permiso) | Existe `purchase:register` en `permissions.ts`, sin interfaz |
| Productos | Sí | M9 |
| Inventario | Sí | M11 |
| Categorías | Sí (dentro de Menú) | Alta y borrado; no hay edición de nombre ni orden manual en la interfaz (la tabla tiene `position`) |
| Clientes | **No** | Solo `customer_name` / `customer_phone` / dirección en `orders`; sin catálogo de clientes |
| Proveedores | **No** | — |
| Caja / apertura y cierre / movimientos de efectivo | Sí | M8 |
| Créditos y cuentas por cobrar | **No** | Las "cuentas abiertas" del POS son órdenes sin pagar del turno, no crédito |
| Devoluciones | Parcial | Reembolso de pago (`refund_payment`) en Órdenes; sin devolución de productos/stock |
| Facturación (CFDI) | **No** | — |
| Sucursales / almacenes | **No** | Un negocio = una ubicación |
| Empleados / usuarios | Sí | M14 |
| Roles y permisos | Sí | M14 + M15 + `permissions.ts` |
| Reportes / estadísticas | Sí | M12 (dos pantallas) |
| Configuración | Sí | M15, M16, M17, M3 |
| Notificaciones | Parcial | WhatsApp a clientes (M17); sin centro de notificaciones interno; toasts solo en POS y admin |
| Historial de operaciones | Parcial | Órdenes (50 últimas), movimientos de caja del turno, cola de impresión, historial de WhatsApp |
| Auditoría | Sí | M13 |
| **Adicionales no listados** | Sí | Cocina/KDS (M7), Recetas (M10), Impresión (M16), WhatsApp (M17), Administración de plataforma (M18), Legal (M2), Suscripción (M3) |
| **Fantasma** | — | `expenses` (Gastos) se lee en Reportes pero no hay pantalla para registrarlos |

## 3. Matriz de relaciones entre módulos

```mermaid
flowchart LR
  AUTH[Autenticación/Alta] --> SUB[Suscripción]
  SUB -->|límites| POS
  SUB -->|límites| MENU[Catálogo]
  SUB -->|límites| TEAM[Equipo]
  TEAM -->|roles| PERM[Permisos/Config]
  PERM --> NAV[Menú lateral]
  CASH[Caja] -->|turno abierto| POS[Punto de venta]
  MENU --> POS
  INV[Inventario] <--> REC[Recetas]
  MENU --> REC
  POS -->|órdenes| ORD[Órdenes]
  POS -->|comandas| KDS[Cocina]
  POS -->|tickets| PRN[Impresión]
  POS -->|avisos| WA[WhatsApp]
  POS -->|pagos| CASH
  POS -->|descuento stock| INV
  ORD -->|cancel/void/refund| CASH
  ORD --> PRN
  POS --> REP[Analítica/Reportes]
  POS --> HOME[Inicio]
  CASH --> HOME
  ALL[Todos] --> AUD[Auditoría]
  ADMIN[Admin plataforma] --> SUB
```
