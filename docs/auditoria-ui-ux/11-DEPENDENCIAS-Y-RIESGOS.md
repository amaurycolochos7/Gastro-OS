# 11 — Dependencias y riesgos (interfaz ↔ lógica de negocio)

> Commit `f27d3d1`. Objetivo: separar lo que se puede rediseñar sin tocar la funcionalidad de lo que exige cuidado. **No se modificó ninguna lógica.**

## 1. Hallazgo estructural

La lógica de negocio vive **dentro de los componentes de página**: consultas a Supabase, cálculos (totales, descuentos, cambio, diferencias de caja, SLA), validaciones y llamadas a RPC están mezcladas con el JSX. El POS concentra 1 665 líneas y 49 estados. Por eso **un rediseño que reescriba el JSX de una página puede romper la lógica** aunque solo se pretenda cambiar la apariencia. Recomendación para la fase siguiente: cambiar primero CSS/tokens y componentes de presentación, y tocar el JSX de pantallas con lógica solo extrayendo la presentación sin mover los cálculos.

## 2. Mapa de vínculos por área

| Elemento visual | Vinculado con | Archivo(s) | Riesgo |
|---|---|---|---|
| Lista de productos/categorías del POS | `products`, `categories` (consulta directa) | `pos/page.tsx` | Bajo (lectura) |
| Panel de orden: cantidades, notas, subtotal | Estado local; `subtotal`, `discountAmount`, `total`, `changeAmount` calculados en el componente | `pos/page.tsx` | **Alto** (cálculo comercial) |
| Botones Guardar/Enviar/Cobrar | `get_next_folio`, insert en `orders`/`order_items`/`payments`, límites del plan, impresión, WhatsApp | `pos/page.tsx`, `lib/limits.ts`, `lib/print/client.ts` | **Crítico** |
| Modal de cobro | Método, descuento (requiere motivo), efectivo ≥ total, `payments` insert, `status=PAID` | `pos/page.tsx` | **Crítico** |
| Bloque "Entrega y cobro" | Columnas `delivery_address`, `delivery_reference`, `pay_with` (migración `supabase/delivery.sql`) | `pos/page.tsx` | Alto |
| Tarjetas de cuentas abiertas | Estados de orden (`domain/orders/state-machine.ts`), SLA por tiempo, acciones Finalizar/Ya salió/Cobrar/Cancelar | `pos/page.tsx` | Alto |
| Realtime + polling | Canal `pos-open-orders`, polling si falla | `pos/page.tsx`, `kitchen/page.tsx` | Alto (no mover efectos) |
| Detalle de orden y acciones | `cancel_order`, `void_payment`, `refund_payment`, permisos | `orders/page.tsx`, `lib/permissions.ts` | **Crítico** |
| Caja: apertura, movimientos, cierre | `cash_registers`, `cash_movements`, `get_cash_register_summary`, `close_cash_register`, umbral de diferencia, fondo | `cash/page.tsx` | **Crítico** |
| Inventario: movimientos | `update` directo de `stock_current` + insert de `inventory_movements` (no atómico) | `inventory/page.tsx` | **Alto** (y deuda técnica) |
| Menú: producto ↔ inventario | `inventory_item_id`, descuento automático al cobrar | `menu/page.tsx` | Alto |
| Recetas | `product_recipes` | `menu/recipes/page.tsx` | Medio |
| Cocina | `orders.status` update, sonido | `kitchen/page.tsx` | Alto |
| Equipo | `/api/team/create-member` (service role), roles, límites | `settings/team/page.tsx` | Alto |
| Config. negocio | `set_kitchen_enabled`, `set_permission_override` | `settings/business/page.tsx` | Medio |
| Impresión | `/api/print/*`, contrato del agente instalado, ESC/POS | `settings/printing/page.tsx`, `lib/print/*`, `api/print*` | **Alto** (contrato externo) |
| Tickets y corte (HTML) | `@media print`, `#ticket-root`, `#closing-ticket-root`, ancho 80 mm | `TicketPreview.tsx`, `CashClosingPreview.tsx`, bloque `@media print` de `globals.css` | **Alto** (cambiar clases/IDs rompe la impresión) |
| WhatsApp | Plantillas con variables, outbox | `settings/whatsapp/*`, `lib/whatsapp/*` | Medio |
| Menú lateral | `NAV_ITEMS` + `hasPermission` + `kitchen_enabled` | `Sidebar.tsx` | Alto (permisos) |
| Guardas de cuenta | Redirecciones del layout y `SubscriptionGuard` | `dashboard/layout.tsx` | **Crítico** |
| Inicio, Analítica, Reportes, Plan | Lectura y sumas en cliente | páginas respectivas | Medio (cálculos de reporte) |
| Auditoría | Lectura paginada | `audit/page.tsx` | Bajo |
| Auth | Supabase Auth, OAuth, callback con `x-forwarded-*` | `(auth)/*`, `auth/callback` | Alto |
| Admin | 11 RPC `admin_*` | `admin/businesses/page.tsx` | Alto |

## 3. Qué se puede rediseñar con bajo riesgo

- Tokens y estilos en `globals.css` (colores, tipografía, radios, sombras, espaciados) **siempre que se conserven los nombres de clase** que usa el JSX y el bloque `@media print`.
- Layouts de autenticación (AuthHeroLayout, tarjetas centradas), pantallas de estado de cuenta, términos.
- Shell de navegación (apariencia del Sidebar/drawer) sin cambiar `NAV_ITEMS`/permisos.
- Tarjetas KPI, estados vacíos, cargas, badges, encabezados de página.
- Modales genéricos (envoltura visual) sin tocar sus manejadores.

## 4. Qué requiere especial cuidado

1. **POS completo** (cálculos, folios, pagos, entregas, realtime, impresión).
2. **Caja** (arqueo y cierre).
3. **Órdenes** (cancelar/anular/reembolsar).
4. **Inventario** (stock no atómico: cualquier cambio de flujo puede descuadrar existencias).
5. **Plantillas de impresión** (HTML y ESC/POS deben mostrar lo mismo; ancho fijo).
6. **Permisos y menú.**
7. **Compatibilidad iPad iOS 12**: build webpack + `browserslist` + polyfills + plugin `legacy-safari.cjs`. Un rediseño **no** puede introducir `inset`, `aspect-ratio`, `:is()/:where()`, `color-mix()`, flex `gap` en estilos en línea, ni APIs JS sin polyfill (p. ej. `AudioContext` sin prefijo, `structuredClone`, `crypto.randomUUID`).

## 5. Dependencias que pueden dificultar un rediseño global

| Dependencia | Problema |
|---|---|
| `globals.css` monolítico de 10 406 líneas con bloques duplicados | El orden de aparición decide qué regla gana; editar un bloque puede no surtir efecto o pisar otro |
| 260 estilos en línea + 213 hex en TSX | No responden a tokens ni a media queries |
| styled-jsx y CSS Modules aislados | Hay que migrarlos aparte |
| `admin.css` con paleta propia | Segundo sistema visual completo |
| Ausencia de componentes base | Cada cambio de patrón exige tocar N archivos |
| Páginas con lógica + presentación juntas | Riesgo funcional al reestructurar el JSX |
| Soporte Safari 12 | Restringe CSS/JS modernos (ver §4.7) |
| Otra sesión de desarrollo activa sobre `pos/page.tsx` y `globals.css` | Riesgo de conflictos al coordinar el rediseño |

## 6. Riesgos funcionales y de seguridad detectados (no de diseño, pero relevantes)

| # | Severidad | Hallazgo | Evidencia |
|---|---|---|---|
| S1 | **Alta** | `/api/test-inventory` crea registros reales ("Test Item…") e invoca `apply_inventory_movement` para cualquier usuario autenticado | `src/app/api/test-inventory/route.ts` |
| S2 | **Alta (iPad)** | Cocina: `new AudioContext()` sin `webkitAudioContext` → excepción en iOS 12; sin `error.tsx` la pantalla cae | `kitchen/page.tsx:68` |
| S3 | Media | 10 páginas sin guarda de rol en la propia página (solo se oculta el enlace); dependen de RLS | `03-MAPA-NAVEGACION.md` N8 |
| S4 | Media | Inventario actualiza stock con `update` directo + insert separado (condición de carrera / descuadre) | `inventory/page.tsx:422,434` |
| S5 | Media | Overrides de permisos no se reflejan en el menú (Sidebar no pasa overrides) | `Sidebar.tsx` |
| S6 | Media | Inconsistencias rol menú/página (Auditoría, Impresión) | `03` N6–N7 |
| S7 | Baja | Sin `error.tsx`/`not-found.tsx`: errores muestran la pantalla genérica de Next | árbol `src/app` |
| S8 | Baja | `/terms` no es pública (requisito legal en el registro) | verificado |
| S9 | Baja | Variables CSS usadas sin definir (`--font-size-md`, `--shadow-xl`, …) | `07` §2 |
| S10 | Baja | Recursos estáticos sin uso (`public/*.svg` de plantilla) | `02` |
