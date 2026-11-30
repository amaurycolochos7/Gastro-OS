# 08 — Auditoría de experiencia de usuario

> Perspectiva: dueño, cajero, cocinero y encargado de inventario de un restaurante que usan el sistema todo el día, a menudo en una tablet (incluido un iPad mini 2 con iOS 12). Base: código del commit `f27d3d1` + capturas de las pantallas públicas. Calificaciones de 1 (muy malo) a 5 (excelente).

## 1. Evaluación por criterio

| Criterio | Nota | Evidencia | Observación |
|---|---|---|---|
| Facilidad de navegación | 3 | Sidebar de 13 entradas solo con iconos (60 px); en táctil no se despliega con etiquetas | Reconocer 13 iconos sin texto es difícil para personal nuevo; Configuración está dividida en 4 entradas + "Mi plan" oculto en el logo |
| Pasos para operaciones | 3 | Venta directa: categoría → producto → (modal personalizar) → Agregar → Cobrar directo → método → efectivo → Confirmar → Nueva venta | **Cada producto abre un modal** para cantidad/notas aunque no se necesiten: 2 toques extra por partida |
| Claridad de botones | 3 | Textos claros en POS y Caja; jerga en inglés en Órdenes ("Void", "Refund"); iconos sin texto en tarjetas de cuentas abiertas | |
| Jerarquía de información | 3 | POS y cobro con total y cambio destacados; Inicio con KPIs sin acciones; Órdenes como lista plana | |
| Legibilidad | 2 | 54 tamaños de fuente; muchas etiquetas de 10–12 px; textos `--text-muted #94a3b8` sobre blanco | En tablet solo el POS se ajustó |
| Accesibilidad | 2 | 30 atributos `aria-*`/`role` en toda la app; iconos SVG sin `aria-label` en su mayoría; botones de cierre `×` sin etiqueta; `user-scalable=no` y `maximumScale: 1` impiden hacer zoom | |
| Contraste | 2–3 | `#94a3b8` sobre `#fff` ≈ 2.6:1 (no cumple WCAG AA para texto normal); placeholders y metadatos en ese tono; botón deshabilitado "Crear cuenta" en morado claro (verificado en capturas) | |
| Consistencia | 2 | 12 contenedores de página, 9 sistemas de modal, ≥12 familias de botón, 6 estilos de carga, 3 paletas | Ver `05` y `07` |
| Velocidad percibida | 3–4 | `loading.tsx` en navegación, skeleton solo en Inicio; el resto muestra "Cargando…" textual; realtime en POS/Cocina | Mejoró en esta sesión (consultas en paralelo) |
| Formularios | 3 | Validación al enviar; requisitos de contraseña en vivo; errores de Supabase en inglés; solo 4 `<form>` reales (Enter no envía en la mayoría de modales) | |
| Prevención de errores | 3 | Motivo obligatorio en cancelar/void/refund/descuento; arqueo con notas obligatorias si hay diferencia; confirmaciones con DialogContext | Toggles de configuración se aplican sin confirmar; Caja usa `window.alert` |
| Encontrar información | 2 | Sin buscador en Menú, Inventario ni Órdenes; Órdenes limitada a 50 sin filtros; Reportes y Recetas sin acceso desde el menú | |
| Saturación visual | 3 | POS denso pero ordenado; admin muy denso; tarjetas de cuentas abiertas cargadas de botones | |
| Aprovechamiento del espacio | 3 | Tablet: POS ajustado; otras pantallas usan el diseño de escritorio a 1024 px; Cocina con `100vh` dentro de un contenedor con padding | |
| Pantallas pequeñas | 3 | POS con pestañas inferiores; Auditoría con lista móvil; tablas de Equipo/Analítica/Impresión/WhatsApp sin versión móvil | |
| Uso con teclado | 1 | Sin atajos (18 usos de `onKeyDown`/`autoFocus` en todo el proyecto); el POS no tiene buscador ni foco inicial; no hay `Esc` para cerrar modales | Crítico para cajeros con teclado o lector de códigos |
| Operaciones repetitivas | 2 | Sin favoritos/más vendidos, sin repetir última orden, sin cantidades rápidas, sin lector de código de barras | |

**Promedio aproximado: 2.6 / 5.**

## 2. Flujos comerciales críticos

### 2.1 Realizar una venta (mostrador, pago inmediato)
1. Abrir POS → si no hay turno: pantalla "Sin turno abierto" → ir a Caja → abrir turno → volver al POS (**no regresa solo**).
2. Tocar categoría → tocar producto → **modal** (cantidad/notas) → "Agregar a la orden" → repetir.
3. "Cobrar directo" → elegir servicio → método → efectivo (botón rápido o teclado) → Confirmar.
4. Pantalla "Venta completada" → Imprimir (si no es automática) → Nueva venta.

**Fricciones:** modal obligatorio por producto; sin búsqueda; volver a categorías requiere el botón ‹; no hay "agregar rápido" (+1 directo).

### 2.2 Buscar un producto
**No existe búsqueda** en POS, Menú ni Inventario (inspección de código: ningún `input` de búsqueda en esas páginas). Con catálogos de más de ~30 productos, el único camino es navegar por categorías.

### 2.3 Registrar un cliente
**No existe catálogo de clientes.** En el POS se escribe un nombre libre ("Cliente / cuenta…" o "Mesa / nombre…") y un teléfono de WhatsApp por orden; en Llevar/Domicilio, dirección, referencia y "paga con". No hay autocompletado ni historial por cliente.

### 2.4 Cobrar una cuenta abierta
Cuentas abiertas → tarjeta → "Cobrar" → modal de cobro (el "paga con" precarga el efectivo) → Confirmar → venta completada. Fluido. Riesgo: botones de acción pequeños y numerosos en la tarjeta (Finalizar / Ya salió / Cobrar / Retomar / Imprimir / ✕).

### 2.5 Consultar existencias
Inventario muestra tarjetas con stock y unidad, sin buscador, filtros ni ordenamiento por "bajo stock". El indicador de stock mínimo existe por tarjeta (`inventory-status`), pero no hay resumen ni alerta en Inicio.

### 2.6 Cerrar caja
Asistente de 3 pasos claro (Resumen → Arqueo → Cierre) con diferencia coloreada y notas obligatorias. Es la mejor experiencia guiada del sistema. Errores con `window.alert` (rompe la estética y en iPad bloquea la pantalla).

## 3. Problemas de UX priorizados

| # | Problema | Impacto | Pantallas |
|---|---|---|---|
| U1 | Sin búsqueda de productos / ítems / órdenes | Alto en catálogos grandes | POS, Menú, Inventario, Órdenes |
| U2 | Modal obligatorio al agregar cada producto | Alto en horas pico | POS |
| U3 | Navegación solo con iconos en tablet; 13 entradas planas | Medio–alto | Sidebar |
| U4 | Sin atajos de teclado ni foco inicial; `Esc` no cierra modales | Alto para cajeros con teclado | Global |
| U5 | Mensajes de error crudos/en inglés y jerga ("Void", "Refund", "Metadata") | Medio | Auth, Órdenes, Auditoría |
| U6 | Inicio sin accesos rápidos ni KPIs clicables; mismo contenido para todos los roles | Medio | /dashboard |
| U7 | Reportes y Recetas inaccesibles desde el menú | Medio | /dashboard/reports, /recipes |
| U8 | Términos inaccesibles desde el registro | Medio (legal) | /register → /terms |
| U9 | Contraste bajo en texto secundario y deshabilitados | Medio | Global |
| U10 | Zoom deshabilitado (`userScalable:false`) | Medio (accesibilidad) | Global |
| U11 | Diálogos nativos `alert/confirm`: Caja (3), **Órdenes (todas sus notificaciones, 11, vía un `showToast` provisional)** y Admin (confirm) | Medio | Caja, Órdenes, Admin |
| U12 | Registro cortado y sin scroll en pantallas de 768 px de alto | Alto en iPad horizontal y laptops 1366×768 | /register (verificado) |
| U13 | Cocina falla en iOS 12 (AudioContext) | Crítico para iPad mini 2 | /dashboard/kitchen |
| U14 | Órdenes: solo 50, sin filtros; el enlace desde la venta no abre la orden | Medio | /dashboard/orders |

## 4. Lo que funciona bien (conservar)

- Cobro en 2 columnas con botones rápidos de efectivo y cambio grande.
- Pantalla "Venta completada" con "Cambio a entregar" destacado.
- Asistente de cierre de caja de 3 pasos con diferencia y notas obligatorias.
- SLA por colores y tiempo transcurrido en cuentas abiertas.
- Motivo obligatorio en operaciones sensibles (cancelar, anular, reembolsar, descuento).
- Auditoría con tabla en escritorio y lista en móvil + paginación.
- Vista previa en vivo del ticket (Impresión) y del mensaje (WhatsApp).
- Pestañas inferiores del POS en móvil.
