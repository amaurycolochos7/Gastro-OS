# 12 · Matriz de cobertura

Generada por `scripts/design-system/coverage-matrix.cjs` con las evidencias de esta fase:
capturas automatizadas (210 pantallas, anchos 1366, 1024, 768, 390, 375, 360 px, todas las cuentas de prueba) y 15 pruebas funcionales.

**Implementado** en filas con riesgo V2/V3/V6 = evidencia automática correcta, pero falta la verificación real (impresora, bot de WhatsApp, cierre de caja completo).

**Verificado** = capturada en todos los anchos sin desbordamiento horizontal ni errores de página **y** con su prueba funcional correcta (si tiene flujo propio). Las rutas solo revisadas en código quedan como **Implementado**.

| ID | Ruta | Módulo | Archivo | Estado anterior | Cambios | Componentes | Compat. Safari 12 | Responsive | Accesibilidad | Pruebas funcionales | Evidencia | Riesgos | Estado final |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| R01 | `/login` | Acceso | `(auth)/login/page.tsx` | Hero con foto, estilos propios | AuthHeroLayout, errores traducidos | FormField, Input, Button, InlineAlert | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R02 | `/register` | Acceso | `(auth)/register/page.tsx` | Formulario recortado en pantallas bajas | Scroll natural, requisitos en vivo, Términos públicos | FormField, Input, Checkbox, InlineAlert | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F15 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R03 | `/register/verify` | Acceso | `(auth)/register/verify/page.tsx` | Estilos en línea | AccountStatus | AccountStatus, buttonClass | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R04 | `/forgot-password` | Acceso | `(auth)/forgot-password/page.tsx` | Estilos propios | AuthHeroLayout | FormField, Input, Button | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R05 | `/reset-password` | Acceso | `(auth)/reset-password/page.tsx` | Estilos propios | AuthHeroLayout, requisitos | FormField, Input, PasswordToggle | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R06 | `/onboarding` | Acceso | `(auth)/onboarding/page.tsx` | Emojis, estilos en línea | Asistente por pasos | Steps, choice, FormField, InlineAlert | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R07 | `/terms` | Legal | `terms/page.tsx` | Estilos en línea; privada | Plantilla de lectura; pública exacta | reading | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F14 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R08 | `/terms/accept` | Legal | `terms/accept/page.tsx` | Estilos en línea | AccountStatus | AccountStatus, Button, InlineAlert | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F14 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R09 | `/account/blocked` | Cuenta | `account/blocked/page.tsx` | Degradado, estilos en línea | AccountStatus | AccountStatus, Button | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R10 | `/account/suspended` | Cuenta | `account/suspended/page.tsx` | styled-jsx, fondo falso desenfocado | AccountStatus, motivo | AccountStatus, Spinner | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R11 | `/billing/upgrade` | Cuenta | `billing/upgrade/page.tsx` | CSS en cadena, morado propio | AccountStatus + opciones de plan | AccountStatus, Badge, buttonClass | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R12 | `/dashboard` | Inicio | `dashboard/page.tsx` | Tarjetas sin roles, consultas en serie | Centro de control por rol, paralelo | PageHeader, StatCard, ButtonLink, InlineAlert, Skeleton | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 42 capturas (6 anchos) | — | **Verificado** |
| R13 | `/dashboard/pos` | POS | `dashboard/pos/page.tsx` | Sin búsqueda global, 14 modales manuales, emojis | Búsqueda, alta rápida, atajos, Modal | SearchInput, Icon, Modal, QuantityControl, LimitReachedModal | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F01 ✔, F02 ✔, F03 ✔ | 18 capturas (6 anchos) | iPad físico (V1) | **Verificado** |
| R14 | `/dashboard/orders` | Órdenes | `dashboard/orders/page.tsx` | ?open= ignorado, alert() | Filtros, Drawer, deep link | DataTable, Drawer, Textarea, useToast | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F04 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R15 | `/dashboard/kitchen` | Cocina | `dashboard/kitchen/page.tsx` | AudioContext rompía iOS 12 | Reescrita, prioridad por tiempo | Icon, kds-* | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F12 ✔ | 12 capturas (6 anchos) | Realtime local (V4) | **Verificado** |
| R16 | `/dashboard/cash` | Caja | `dashboard/cash/page.tsx` | 3 alert(), modales manuales | Toast/diálogo, Modal, iconos | Modal, KeyValue, Button, Icon | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F10 ✔ | 6 capturas (6 anchos) | cierre completo no ejecutado (V6) | **Implementado** |
| R17 | `/dashboard/menu` | Menú | `dashboard/menu/page.tsx` | Errores silenciosos, × anidado | Búsqueda, categorías centralizadas | Chips, ListGroup, Modal, FormField | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F06 ✔ | 12 capturas (6 anchos) | — | **Verificado** |
| R18 | `/dashboard/menu/recipes` | Recetas | `dashboard/menu/recipes/page.tsx` | Huérfana; guardaba por tecla | Enlazada, guarda al salir, aviso honesto | ListGroup, Card, Modal | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | recetas sin efecto en stock (P1) | **Verificado** |
| R19 | `/dashboard/inventory` | Inventario | `dashboard/inventory/page.tsx` | Sin búsqueda ni filtros | Indicadores, filtros, movimiento conmutable | StatCard, Chips, SegmentedControl, Switch, Modal | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F05 ✔ | 12 capturas (6 anchos) | escritura no atómica (S2) | **Verificado** |
| R20 | `/dashboard/analytics` | Analítica | `dashboard/analytics/page.tsx` | Bucle infinito de consultas | Corregido; tabla con participación | StatCard, DataTable | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R21 | `/dashboard/reports` | Reportes | `dashboard/reports/page.tsx` | Huérfana; emoji de aviso | Indicadores, barras, top 10 | StatCard, InlineAlert, ProgressBar, ListRow | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F11 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R22 | `/dashboard/audit` | Auditoría | `dashboard/audit/page.tsx` | Modal manual, JSON expuesto | Drawer, datos técnicos plegables | DataTable, Drawer, KeyValue, Badge | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F08 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R23 | `/dashboard/settings/business` | Negocio | `dashboard/settings/business/page.tsx` | Checkboxes sueltos | Ajustes con Switch | Switch, ui-settings, useToast | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F07 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R24 | `/dashboard/settings/team` | Equipo | `dashboard/settings/team/page.tsx` | Rol inicial erróneo; reenvío falso | Tabla/lista, correcciones | DataTable, Modal, FormField, StatusIndicator | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F09 ✔ | 6 capturas (6 anchos) | — | **Verificado** |
| R25 | `/dashboard/settings/whatsapp` | WhatsApp | `dashboard/settings/whatsapp/page.tsx` | Switch y tabla propios | Secciones, componentes del sistema | Switch, DataTable, FormField, Badge | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | sin bot en local (V3) | **Implementado** |
| R26 | `/dashboard/settings/printing` | Impresión | `dashboard/settings/printing/page.tsx` | Botones y tabla propios | Secciones, componentes del sistema | KeyValue, Switch, SegmentedControl, DataTable | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | impresión física (V2) | **Implementado** |
| R27 | `/dashboard/settings/plan` | Mi plan | `dashboard/settings/plan/page.tsx` | Huérfana; .single() frágil | Contexto, uso del plan | Card, KeyValue, ProgressBar, Badge | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |
| R28 | `/admin/businesses` | Admin | `admin/businesses/page.tsx + layout.tsx` | Cabecera oscura, título invisible, emojis, confirm() | Barra del sistema; tabla/lista, panel con pestañas y modales del sistema; avisos con Deshacer | Page, DataTable, Drawer, Tabs, Modal, InlineAlert, useToast | estática ✔ | ✔ sin desbordamiento | componentes del sistema | F13 ✔ | 6 capturas (6 anchos) | marcado propio pendiente | **Verificado** |
| R29 | `/admin` | Admin | `admin/page.tsx` | Redirección | — | — | — | — | — | — | — | — | No aplica |
| R30 | `/` | Raíz | `page.tsx` | Redirección | — | — | — | — | — | — | — | — | No aplica |
| R31 | `404 / error` | Errores | `not-found.tsx, error.tsx, global-error.tsx, dashboard/error.tsx` | No existían | Nuevas, sin detalles técnicos | AccountStatus, ErrorState | estática ✔ | ✔ sin desbordamiento | componentes del sistema | sin flujo propio | 6 capturas (6 anchos) | — | **Verificado** |

## Resumen
- Verificado: 26
- Implementado: 3
- No aplica: 2

Compatibilidad Safari 12: verificación estática del build (`check-compat.cjs`, 0 problemas); falta la prueba en el iPad físico (V1), por eso ninguna fila declara compatibilidad probada en dispositivo.

## Modales e interfaces sin ruta

| Interfaz | Dónde | Componente | Evidencia |
|---|---|---|---|
| Personalizar producto | POS | Modal | F02 ✔ |
| Cobro (pago) y Venta completada | POS | pay-overlay (fase previa) | F03 ✔ |
| Cancelar orden | POS | Modal crítico | código |
| ¿Imprimir ticket? tras cobrar | POS | pos-print-prompt + Icon | código |
| Límite del plan | POS · Menú · Equipo | LimitReachedModal | código |
| Detalle de orden | Órdenes | Drawer | F04 ✔ |
| Motivo de cancelación / anulación / reembolso | Órdenes | Modal + Textarea | código |
| Asistente de cierre de caja | Caja | cw-* + Icon | código |
| Corte realizado | Caja | Modal | código |
| Detalle de movimiento | Caja | Modal + KeyValue | código |
| Nuevo / editar producto | Menú | Modal + FormField | F06 ✔ |
| Categorías | Menú | Modal | código |
| Agregar ingrediente | Recetas | Modal | código |
| Nuevo artículo | Inventario | Modal + Switch | código |
| Movimiento de stock | Inventario | Modal + SegmentedControl | F05 ✔ |
| Agregar empleado | Equipo | Modal | F09 ✔ |
| Cambiar rol | Equipo | Modal | código |
| Detalle de auditoría | Auditoría | Drawer | F08 ✔ |
| Confirmaciones (eliminar, quitar acceso, salir…) | Global | useDialog → AlertDialog | F06 ✔, F13 ✔ |
| Aviso de novedades | Panel | Modal | código |
| Pantalla completa (guía) | Panel | Modal | código |
| Toasts | Global | ToastProvider | F06 ✔, F07 ✔ |
| Sin acceso | Panel | RequireAccess + EmptyState | F11 ✔ |

"código" = migrado y revisado en código y capturas de su pantalla, sin prueba funcional automatizada propia.
