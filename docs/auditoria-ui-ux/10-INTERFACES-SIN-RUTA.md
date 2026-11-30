# 10 — Interfaces sin ruta propia

> Commit `f27d3d1`. Inventario de todo lo que el usuario ve sin cambiar de URL. Fuente: búsqueda de `modal-overlay`, `*-modal`, `drawer`, `toast`, `alert(`, `confirm(`, `title=`, `@media print` y componentes condicionales en `src/`.

## 1. Modales y diálogos (31 + 4 nativos)

| # | Interfaz | Archivo | Se activa con | Función | Implementación / clases | Componentes y datos |
|---|---|---|---|---|---|---|
| D01 | Personalizar producto | `dashboard/pos/page.tsx` | Tocar un producto | Cantidad, notas, subtotal, "Agregar a la orden" | Modal genérico `.modal-overlay/.modal-content` | Estado local |
| D02 | **Cobro** | `pos/page.tsx` | "Cobrar directo" / "Cobrar" de una cuenta | Servicio, método, descuento con motivo, efectivo con botones rápidos, cambio/falta, confirmar | Propio `.pay-*` (2 columnas; hoja inferior en móvil) | orders, order_items, payments, get_next_folio; impresión automática |
| D03 | **Venta completada** | `pos/page.tsx` | Pago confirmado | Cambio a entregar, resumen, Imprimir ticket, Nueva venta, enlace a la orden | Propio `.done-*` | /api/print o `window.print` |
| D04 | Límite alcanzado (ventas/día) | `pos/page.tsx` | `checkLimit` falla | Informa límite del plan | Genérico + emoji 🚫 | lib/limits |
| D05 | Cancelar orden | `pos/page.tsx` | ✕ en tarjeta de cuenta abierta | Motivo obligatorio | Genérico | orders update / RPC |
| D06 | Detalle de orden | `dashboard/orders/page.tsx` | Tocar una orden | Partidas, pagos, total, acciones por permiso | Genérico | orders, order_items, payments |
| D07 | Cancelar orden | `orders/page.tsx` | Botón en detalle | Motivo obligatorio | Genérico | rpc cancel_order |
| D08 | Void (anular pago) | `orders/page.tsx` | Botón en detalle (`payment:void`) | Motivo obligatorio | Genérico | rpc void_payment |
| D09 | Refund (reembolso) | `orders/page.tsx` | Botón en detalle (`payment:refund`) | Motivo obligatorio | Genérico | rpc refund_payment |
| D10 | **Asistente de cierre de caja** | `dashboard/cash/page.tsx` | "Cerrar caja" | 3 pasos: Resumen, Arqueo, Cierre | Propio `.cw-*` sobre `.modal-content` | get_cash_register_summary, close_cash_register |
| D11 | Corte correcto | `cash/page.tsx` | Cierre exitoso | Imprimir corte / continuar | Genérico + `.cw-success` | `window.print` + CashClosingPreview |
| D12 | Detalle de movimiento | `cash/page.tsx` | Tocar un movimiento | Tipo, monto, razón, fecha | Propio `.movement-detail-modal` | — |
| D13 | Nuevo / editar producto | `dashboard/menu/page.tsx` | "+ Producto" / editar | Nombre, precio, categoría (con alta en línea), inventario vinculado | Propio `.menu-modal-*` | products, categories, inventory_items |
| D14 | Nueva categoría | `menu/page.tsx` | "+ Categoría" | Nombre | Propio `.menu-modal-*` | categories |
| D15 | Límite (productos) | `menu/page.tsx` | `checkLimit` | — | Genérico + 🚫 | lib/limits |
| D16 | Agregar ingrediente | `menu/recipes/page.tsx` | "Agregar" en receta | Ingrediente y cantidad | Genérico sin `.modal-body` | product_recipes |
| D17 | Nuevo ítem de inventario | `inventory/page.tsx` (`NewItemModal`) | Botón nuevo | Nombre, categoría, unidad, stock inicial/mínimo, auto | Genérico `.modal-md` | inventory_items |
| D18 | Movimiento de inventario | `inventory/page.tsx` (`MovementModal`) | Entrada/Salida/Ajuste | Cantidad, razón, vista previa | Genérico `.modal-sm` | inventory_items update + inventory_movements insert |
| D19 | Detalle de auditoría | `dashboard/audit/page.tsx` | Fila/tarjeta | Acción, entidad, ID, fecha, usuario, metadatos JSON + copiar | Genérico (`maxWidth` en línea) | audit_logs |
| D20 | Agregar empleado | `settings/team/page.tsx` | "Agregar empleado" | Nombre, correo/teléfono, contraseña, rol | Genérico `.modal-md` | /api/team/create-member |
| D21 | Cambiar rol | `settings/team/page.tsx` | Acción en fila | Nuevo rol | Genérico (cierre `btn btn-icon ✕`) | business_memberships update |
| D22 | Límite (usuarios) | `settings/team/page.tsx` | `checkLimit` | — | Genérico + 🚫 | lib/limits |
| D23 | Guía de pantalla completa | `components/FullscreenButton.tsx` | Botón sin Fullscreen API | Instrucciones "Agregar a inicio" | Genérico vía portal | — |
| D24 | `confirm()` del sistema | `lib/context/DialogContext.tsx` | `useDialog().confirm` (8 usos) | Confirmaciones (cerrar sesión, borrar producto/categoría, desactivar ítem/miembro, revocar clave…) | `.dialog-box` | — |
| D25 | `alert()` del sistema | `DialogContext.tsx` | `useDialog().alert` (≈13 usos) | Avisos | `.dialog-box` | — |
| D26 | Novedades (flyer) | `components/UpdateFlyer.tsx` | Al entrar, hasta N veces (`localStorage`) | Anuncia impresión de tickets | Propio `.update-flyer-*` | localStorage |
| D27 | Drawer de negocio (admin) | `admin/businesses/page.tsx` | Tocar tarjeta de negocio | 5 pestañas de detalle y acciones | Propio `.admin-drawer` | admin_get_business_detail y acciones |
| D28 | Confirmar acción (admin) | `admin/businesses/page.tsx` | Asignar/cambiar/suspender/extender… | Confirmación con detalle | Propio `.admin-modal` (+`--wide`) | RPC admin_* |
| D29 | Eliminar negocio (admin) | idem | Acción peligrosa | Confirmación reforzada | `.admin-modal` | admin_delete_business |
| D30 | Restaurar negocio (admin) | idem | Negocio eliminado | Confirmación | `.admin-modal` | admin_restore_business |
| D31 | Guía de vinculación WhatsApp | `settings/whatsapp/WaPair.tsx` | Estado sin vincular | Código + teléfono simulado por pasos (‹ ›) | En línea (no modal) | /api/whatsapp/pair |
| N1 | `alert()` nativo | `dashboard/cash/page.tsx` ×3 | Errores de resumen/cierre, notas requeridas | — | Diálogo del navegador | — |
| N2 | `alert()` nativo | `dashboard/orders/page.tsx` (vía `showToast`, 11 usos) | Éxito/error de cancelar, void, refund, reimprimir | — | Diálogo del navegador | — |
| N3 | `confirm()` nativo | `admin/AdminLogoutButton.tsx` | Cerrar sesión admin | — | Diálogo del navegador | — |

**Botones de cierre distintos:** `×` en `.btn-close` (10), `&times;` en `.modal-close`, `✕` en `.btn btn-icon`, SVG en `.menu-modal-close`, `.cw-close`, `.pay-close`, `.admin-drawer__close`.
**Comportamiento:** casi todos cierran al tocar el fondo (`onClick` en overlay con `stopPropagation`); ninguno cierra con `Esc`; ninguno atrapa el foco (*focus trap*); el asistente de caja y "venta completada" no cierran con el fondo (correcto, por seguridad).

## 2. Notificaciones y mensajes

| Tipo | Dónde | Implementación |
|---|---|---|
| Toast | POS (29 llamadas) | `.toast .toast-success/-error`, 3 s |
| Toast | Admin | `.admin-toast--{tipo}` |
| Error en formulario | Login, registro, recuperación, onboarding, términos | `.form-error-box` / texto rojo |
| Error en modal | Inventario, Equipo | `.alert .alert-danger` |
| Mensaje en tarjeta | Impresión, WhatsApp | `s.muted` / `s.error` (CSS Module) |
| Banner | Inicio (plan), Plan (avisos `.plan-warning`) | Enlace / tarjeta |
| Indicadores de estado | Punto realtime (POS, Cocina), punto del agente (Impresión), estado WhatsApp | Puntos de color con `title` |
| Tooltips | 24 atributos `title=` nativos | Navegador (no visibles en táctil) |
| Popovers / menús contextuales | **No existen** | — |
| Selectores personalizados | **No existen** (solo `<select>` nativo, 17) | — |

## 3. Asistentes de varios pasos

| Asistente | Pasos | Indicador de progreso |
|---|---|---|
| Onboarding | Modo → Nombre → Tipo de comida | Propio (dentro de `.auth-card`) |
| Cierre de caja | Resumen → Arqueo → Cierre | `.cw-steps` con círculos y línea |
| Vinculación WhatsApp | Código → guía de 4–5 pantallas | Flechas ‹ › |
| Restablecer contraseña | Correo → enlace → nueva contraseña | Ninguno (rutas distintas) |

## 4. Interfaces condicionales relevantes

| Pantalla | Condición | Cambia |
|---|---|---|
| POS | Sin turno de caja | Pantalla completa "Sin turno abierto" en vez del POS |
| POS | `kitchenEnabled` | "Mesa / nombre" vs "Cliente / cuenta"; "Enviar a cocina" vs "Guardar cuenta"; "Órdenes" vs "Cuentas" |
| POS | `editingOrderId` | Encabezado "Editando: X", Salir, campo de teléfono con "Guardar teléfono", botón "Actualizar" |
| POS | Tipo Llevar/Domicilio | Bloque "Entrega y cobro" (dirección, referencia, paga con, cambio) |
| POS | Agente de impresión / auto-imprimir | Imprime al cobrar o deja botón |
| POS | Ancho ≤768 px | Pestañas inferiores |
| Cuentas abiertas | Estado y tipo de servicio | Botones Finalizar / Ya salió / Cobrar; franja SLA |
| Órdenes | Permisos `order:cancel`, `payment:void`, `payment:refund` | Botones del detalle |
| Inicio | Rol OWNER | Banner de plan |
| Sidebar | Rol, permisos, `kitchen_enabled` | Entradas visibles |
| Impresión | OWNER/ADMIN | Formulario editable (`fieldset disabled` si no) |
| WhatsApp | Estado del bot | 4 vistas distintas de la tarjeta de estado |
| Caja | Turno abierto/cerrado; diferencia del arqueo | Apertura vs panel; notas obligatorias |
| Auditoría, Equipo, Config., WhatsApp | Rol | "No tienes acceso" |

## 5. Documentos imprimibles y plantillas

| Documento | Archivo | Formato | Activación | Notas |
|---|---|---|---|---|
| Ticket de venta (navegador) | `dashboard/pos/TicketPreview.tsx` | HTML oculto `#ticket-root` + `@media print` (`@page 80mm`) | "Imprimir ticket" sin agente, reimpresión | 27 estilos en línea; variante **NO PAGADO** para entregas (desde `f27d3d1`) |
| Ticket de venta (impresora térmica) | `src/lib/print/ticket.ts` (`buildTicketDoc` / `toEscPos`) | ESC/POS (48 o 32 columnas) | Encolado vía `/api/print/orders/:id/ticket` | Texto grande `GS ! 0x11` para "NO PAGADO"; misma información que TicketPreview, implementada por separado |
| Vista previa del ticket | `settings/printing/page.tsx` | `<pre>` sobre "papel" simulado | Al editar ajustes | Usa `/api/print/sample` |
| Ticket de prueba | `/api/print/test` | ESC/POS | Botón "Probar" | — |
| Corte de caja | `dashboard/cash/CashClosingPreview.tsx` | HTML oculto `#closing-ticket-root` + `@media print` | "Imprimir" en el modal de éxito | 30 estilos en línea, 7 hex |
| Exportación CSV (admin) | `admin/businesses/page.tsx` (`exportCSV`) | CSV | Botón exportar | — |
| Comprobantes fiscales / facturas | **No existen** | — | — | — |
| Reportes imprimibles | **No existen** | — | — | Reportes y Analítica no tienen versión de impresión ni exportación |
