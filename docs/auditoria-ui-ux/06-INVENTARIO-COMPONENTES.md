# 06 — Inventario de componentes reutilizables

> Commit `f27d3d1`. Versión legible por máquina: `inventario-componentes.json`.

## Hallazgo principal

**No existe una biblioteca de componentes.** No hay `src/components/`, ni `Button`, `Input`, `Modal`, `Card`, `Table`, `Badge` como componentes React. La "reutilización" se hace **copiando marcado JSX con las mismas clases CSS globales** (`.btn`, `.modal-overlay`, `.form-group`…). En consecuencia:

- Hay 18 componentes React fuera de las páginas, casi todos de un solo uso.
- Los patrones de UI (botón, modal, campo, tarjeta, badge, tabla, vacío, carga) existen como **clases CSS** con muchas variantes paralelas.
- Un cambio en una clase global (p. ej. `.btn`, `.modal-content`, `.card`, `.form-input`) afecta a muchas pantallas a la vez; esa es la **palanca principal** para un rediseño incremental.

## 1. Componentes React

| Componente | Archivo | Función | Pantallas | Variantes | Dependencias | Estilos | Reutilización | Similares / duplicados | Centralizable | Riesgo al modificar |
|---|---|---|---|---|---|---|---|---|---|---|
| Sidebar | `src/app/dashboard/components/Sidebar.tsx` (321 l.) | Menú lateral escritorio + header y drawer móvil + heartbeat + logout | Todas `/dashboard/*` | escritorio (60/220 px), móvil (drawer) | permissions, DialogContext, supabase (rpc heartbeat), FullscreenButton | `.sidebar*`, `.mobile-header`, `.mobile-drawer*` (globals) | Alta | Header admin (`admin/layout.tsx`) | Sí (shell de app) | **Alto**: navegación y permisos |
| FullscreenButton | `…/components/FullscreenButton.tsx` (142 l.) | Pantalla completa / guía PWA | Sidebar, drawer | sidebar, drawer | react-dom portal | `.sidebar-link`, `.mobile-drawer-link`, modal genérico | Media | — | Ya centralizado | Bajo |
| SubscriptionGuard | `…/components/SubscriptionGuard.tsx` | Vigila suscripción (sin UI) | Layout dashboard | — | supabase | — | Global | Guardas del layout | N/A | Bajo visual / alto funcional |
| UpdateFlyer | `…/components/UpdateFlyer.tsx` (95 l.) | Modal de novedades (localStorage) | Layout dashboard | — | localStorage | `.update-flyer*` | Baja | Modal genérico | Sí (anuncios) | Bajo |
| BusinessProvider / useBusiness | `src/lib/context/BusinessContext.tsx` | Negocio, rol, usuario | 14 páginas | con/sin `initial` | supabase | — | Muy alta | — | Ya | **Alto** (lógica) |
| DialogProvider / useDialog | `src/lib/context/DialogContext.tsx` (124 l.) | `confirm()` y `alert()` asíncronos | Sidebar, Menú, Inventario, Equipo, Impresión, WhatsApp, Config | danger, warning, primary, success | — | `.dialog-box`, `.modal-overlay` | Media (Caja y Admin usan `window.alert/confirm`) | `window.alert`, modales con motivo | Sí — debería ser el único | Bajo |
| AuthHeroLayout | `src/app/(auth)/components/AuthHeroLayout.tsx` | Split hero + formulario | login, register, forgot, reset | props de títulos/viñetas | `public/login-hero.png` | `.login-split`, `.login-hero`, `.auth-*` | Alta | Tarjeta centrada de onboarding/verify | Sí | Bajo |
| GoogleSignInButton | `src/app/(auth)/components/GoogleSignInButton.tsx` | OAuth | login, register | — | supabase | `.btn-google` | Media | `.btn-secondary` | Sí | Bajo |
| AdminLogoutButton | `src/app/admin/AdminLogoutButton.tsx` | Logout admin con `confirm()` nativo | Admin | — | supabase | `admin.css` | Baja | Logout del Sidebar (usa DialogContext) | Sí | Bajo |
| TicketPreview | `src/app/dashboard/pos/TicketPreview.tsx` (≈208 l.) | Plantilla HTML de ticket para `window.print` | POS (venta y reimpresión) | pagado / no pagado (entrega) | — | 27 estilos en línea, `@media print` | Media | `lib/print/ticket.ts` (ESC/POS) genera el mismo ticket en otro formato | Unificar contenido con `ticket.ts` | **Alto** (documento al cliente) |
| CashClosingPreview | `src/app/dashboard/cash/CashClosingPreview.tsx` (155 l.) | Plantilla del corte de caja | Caja | — | — | 30 estilos en línea, 7 hex | Baja | TicketPreview | Plantilla de impresión común | **Alto** (documento contable) |
| NewItemModal | `src/app/dashboard/inventory/page.tsx` | Alta de ítem | Inventario | — | supabase | modal genérico `.modal-md` | Local | Modales de Menú y Equipo | Sí (Modal + FormField) | Medio |
| MovementModal | `src/app/dashboard/inventory/page.tsx` | Entrada/salida/ajuste/merma | Inventario | 4 tipos | supabase | modal genérico `.modal-sm` | Local | — | Sí | **Alto** (stock) |
| Switch | `src/app/dashboard/settings/whatsapp/page.tsx` | Interruptor `role="switch"` | WhatsApp | — | — | CSS Module | Local | `.toggle-label` (checkbox) en Config e Inventario | **Sí** — no existe uno global | Bajo |
| WaCodeLink / PhoneGuide / PhoneScreen / Spinner / Tap / Bar | `…/whatsapp/WaPair.tsx` (282 l.) | Vinculación con guía animada | WhatsApp | — | — | CSS Module | Local | — | No | Medio |
| Iconos admin (11 `Icon*`) | `src/app/admin/businesses/page.tsx` | SVG | Admin | — | — | — | Local | Objeto `Icons` del Sidebar, 155 SVG en línea | **Sí** (set de iconos único) | Bajo |
| `Icons` (objeto) | `src/app/dashboard/components/Sidebar.tsx` | Iconos del menú | Sidebar | — | — | — | Local | idem | Sí | Bajo |
| DashboardLoading | `src/app/dashboard/loading.tsx` | Spinner de navegación | `/dashboard/*` | — | — | `.dashboard-loading*` | Alta | 6 estilos de carga | Sí | Bajo |

## 2. Patrones CSS que funcionan como "componentes"

| Patrón | Clases base | Variantes y duplicados encontrados | Pantallas | Centralizar |
|---|---|---|---|---|
| **Botón** | `.btn` + `.btn-primary/-secondary/-ghost/-danger/-icon`, tamaños `.btn-sm/.btn-lg`, `.w-full` | ≥12 familias: `.pos-action-btn`, `.pos-service-btn`, `.pos-card-action-btn`, `.pos-builder-*-btn`, `.pay-confirm`, `.pay-method`, `.pay-quick-btn`, `.done-btn`, `.menu-*`, `.cw-*`, `.admin-plan-btn`, `.suspended-btn-secondary`, `linkBtn` (módulos), `.btn-google`. **6 usos de `btn-secondary` y 4 de `btn-primary` sin `.btn`** (no heredan la base) | Todas | **Prioridad 1** |
| **Modal** | `.modal-overlay` + `.modal-content/-header/-body/-footer/-title`, tamaños `.modal-sm/-md` | `.menu-modal-*`, `.cw-modal`, `.movement-detail-modal`, `.pay-modal`, `.done-modal`, `.dialog-box`, `.admin-modal`, `.admin-drawer`, `.update-flyer`; `.modal-overlay` definido 3 veces; 6 botones de cierre distintos | 25 aperturas de modal | **Prioridad 1** |
| **Campo** | `.form-group`, `.form-label`, `.form-input`, `.form-hint`, `.form-helper`, `.form-row` | `.form-input` definido 3 veces; inputs propios en POS (`.pos-builder-table-input`), cobro (`.pay-input`, `.pay-cash-input`), caja (`.cash-open-*`, `.cw-input-wrap`), menú (`.menu-form-group`, `.menu-input-price`), descuento, login (`.login-input-with-icon`) | Todos los formularios | **Prioridad 1** |
| **Tarjeta** | `.card` | `.dashboard-card`, `.cash-stat`, `.cash-balance-card`, `.report-stat-card`, `.analytics-card-summary`, `.plan-card`, `.inventory-card`, `.pos-sidebar-card`, `.category-card`, `.pos-product-card`, `.admin-biz-card` | Todas | Prioridad 2 |
| **KPI / estadística** | — (no hay base) | `.dashboard-card`, `.cash-stat`, `.report-stat-card`, `.analytics-card-summary`, `.plan-limit-item` | Inicio, Caja, Reportes, Analítica, Plan | Prioridad 2 |
| **Badge / pill** | `.badge` | `.role-badge`, `.status-badge`, `.audit-badge`, `.plan-badge`, `.admin-badge`, `.pos-time-badge`, `.pos-service-badge`, `.menu-product-badge`, `.cw-badge`, `.pill_*` (2 módulos) | Varias | Prioridad 2 |
| **Tabla** | — (no hay base) | `.analytics-table`, `.audit-table`, `.team-table`, `.table` (2 CSS Modules) | 5 tablas | Prioridad 2 |
| **Encabezado de página** | `.page-header`, `.page-title` | `.menu-header`, `.cash-header`, `.dashboard-header`, `.analytics-header`, `.upgrade-header`, `.kds-header` (en línea); volver: `.back-link` y `.breadcrumb-link` | Todas | Prioridad 1 (layout de página) |
| **Estado vacío** | `.empty-state` | `.menu-empty`, `.pos-sidebar-empty`, `.analytics-empty`, `.audit-empty`, `.cash-movements-empty`, `.empty-recipe` | Varias | Prioridad 2 |
| **Carga** | `.spinner` | `.page-loading`, `.menu-loading`, `.analytics-loading`, `.skeleton`, `.dashboard-loading`, `.p-lg` + texto | Todas | Prioridad 2 |
| **Toast** | `.toast`, `.toast-success/-error` | `.admin-toast`; Órdenes declara `showToast` pero usa `alert()` nativo | POS, Admin | Prioridad 2 |
| **Toggle** | `.toggle-label` (checkbox) | `Switch` (WhatsApp, CSS Module), checks `s.check` (Impresión) | Config, Inventario, WhatsApp, Impresión | Prioridad 3 |
| **Segmentado** | `.pos-service-toggle` | `.pay-segment`, `.service-type-buttons` (CSS heredado sin uso actual), `.discount-type-toggle` | POS | Prioridad 3 |
| **Utilidades** | `.flex`, `.flex-col`, `.items-center`, `.justify-between`, `.gap-sm/-md/-lg`, `.text-muted`, `.text-sm`, `.text-center`, `.mb-md`, `.p-lg`, `.w-full`… | Conviven con Tailwind instalado y sin usar | Varias | Decidir: utilidades propias o Tailwind |

## 3. Componentes con mayor efecto global si se modifican

| Pieza | Afecta a | Por qué es palanca |
|---|---|---|
| Variables `:root` de `globals.css` (40) | Toda la app salvo admin, CSS Modules (parcial), styled-jsx y estilos en línea | 210 usos de `--spacing-md`, 107 de `--border-color`, 91 de `--color-primary`… |
| `.btn*` | ~80 botones en 20+ pantallas | Base de botones, aunque hay muchas familias paralelas |
| `.modal-overlay/.modal-content/.modal-header/.modal-body/.modal-footer` | 15+ modales | Unificar con los modales propios daría coherencia inmediata |
| `.form-group/.form-label/.form-input` | Todos los formularios genéricos | |
| `.card`, `.page-header`, `.empty-state` | 10+ pantallas | |
| `Sidebar` | Toda la navegación | Agrupar configuración, añadir Reportes/Recetas, rol coherente |
| `AuthHeroLayout` | 4 pantallas de acceso | |

## 4. Riesgo de modificación

- **Alto:** TicketPreview, CashClosingPreview y `lib/print/ticket.ts` (documentos impresos; dependen de `@media print` y de anchos de 58/80 mm), MovementModal (stock), modales de cobro/cancelación/void/refund (dinero), Sidebar (permisos), BusinessContext.
- **Medio:** modales de alta/edición (validaciones en el componente), WaPair.
- **Bajo:** layouts de autenticación, tarjetas KPI, estados vacíos y de carga, iconos.
