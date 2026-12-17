---
name: gastroos-apple-design
description: Sistema de diseño de GastroOS (lenguaje Apple adaptado a POS). Úsala SIEMPRE antes de crear o modificar cualquier pantalla, componente, modal, estilo o texto de interfaz de GastroOS (src/app, src/components, src/styles). Define tokens, componentes autorizados, patrones de POS/Cocina/formularios, navegación por roles, compatibilidad Safari 12 y prácticas prohibidas.
---

# GastroOS · Apple Design

GastroOS usa un único sistema de diseño. Ninguna pantalla nueva puede traer estilos, colores,
iconos o modales propios. Si algo no existe en el sistema, se agrega al sistema (componente +
token + documentación), no a la página.

Fuente: lenguaje Apple descrito en `BarberSistem/DESIGN.md` (análisis público de
awesome-design-md, **no** es un recurso oficial de Apple), adaptado a un punto de venta.
Documentación completa: `docs/apple-design-system/`.

## Identidad en una línea
Tema claro de alto contraste, letra del equipo, listas con reglas finas, **un significado por color**,
botones grandes, sin sombras, sin tarjetas decorativas y con radios cortos.

## Color: un significado por color (norma desde diciembre de 2026)
| Color | Significa | Tokens |
|---|---|---|
| Verde | dinero, cobrar | `--success` (botón `success`) |
| Azul `#1656c4` | listo, entregar | `--info` |
| Ámbar | preparando | `--prep` (fondo), `--warning` (texto), `--warning-fill` |
| Rojo | deuda, atrasado, cancelar o borrar de verdad | `--danger` |
| Negro y grises | navegación y selección | `--accent`, `--ink`, `--ink-2`, `--line` |

El color siempre va acompañado de la palabra (WCAG 1.4.1). Texto con contraste ≥ 4.5:1 e indicadores ≥ 3:1.
No uses un color de estado como adorno. Cerrar un turno o salir sin guardar no es rojo.

## Tipografía, geometría y texto
- Letra del equipo (`--font-system` y `--font-num`: -apple-system, Segoe UI, Roboto). Sin fuentes
  descargadas ni CDN. Importes y números de pedido con la clase `.num` (cifras tabulares).
- Texto de operación ≥ 16 px. Objetivos táctiles ≥ 48 px con 8 px de separación.
- Radios cortos (`--radius-xs` a `--radius-xl`). Sin píldoras salvo el interruptor.
- Listas compactas con reglas finas; sin tarjetas de producto, sin rótulos espaciados en mayúsculas,
  sin el mismo icono repetido en cada producto.
- Textos cortos y llanos («Debe $95», «Cobrar ahora · y preparar», «Preparar · paga al entregar»).
  Nunca «mandar a cocina» ni «a cuenta».

## Punto de venta (`/dashboard/pos`, estilos `pv-*` en `src/styles/modules/sales.css`)
Una sola pantalla para mostrador, restaurante y food truck; lo que cambia es configuración.
- Disposición: ≥ 1000 px pedidos | carta | cuenta; 700 a 999 px pedidos arriba; teléfono Vender / Pedidos.
- Barra superior con botones **con texto**: «Caja» (abrir turno, entradas y salidas, arqueo, cierre) y «Menú».
  Desde Caja se vuelve con «‹ Vender» sin perder el borrador. No hay pestaña de caja dentro de la venta.
- Carta en lista por categoría. **Tocar un producto agrega 1 «con todo», sin ventana.** La fila se despliega
  ahí mismo con las unidades agrupadas («3 con todo · Cambiar una», «1 sin cebolla · Cambiar»).
- Editor en línea (`UnitEditor`): «Toca lo que NO lleva» (rejilla; lo tocado queda tachado en rojo), extras con
  precio, nota y «Listo». Solo ingredientes configurados. Sin paso «¿Cuántas?» ni «La 1…La 5».
- «−» quita primero una unidad sin cambios. Sin ingredientes ni extras: solo cantidad (la nota se pone desde la cuenta).
- Desde la cuenta, tocar un renglón abre el mismo editor debajo, con «Quitar».
- Lo impreso y lo guardado sale de `composeNotes`; el texto en pantalla («sin…», «con…») no cambia ese formato.
- Solo los tipos de servicio que el negocio tiene activos; Domicilio pide dirección.
- Cada pedido muestra lo que lleva, lo que debe, el tiempo («tarde» en rojo desde 15 min), **un botón**
  con el siguiente paso (Listo · Ya salió · Cobrar · Entregar) y «Más».
- **Sin avisos con «Deshacer».** Solo una línea breve abajo (2 s) que no tapa ni bloquea; para corregir:
  «Regresar» en «Más» y en «Ver entregados».
- «Salir sin guardar» (enlace) y «Cancelar pedido» (botón rojo dentro de «Más», con motivo) nunca se parecen.
- Modificar un pedido usa la misma pantalla: «Nuevo», «Ya no:» y «Cobrar $X» o «Guardar y devolver $X».
- Sin turno, el cobro ofrece abrirlo ahí mismo y regresa al mismo importe.

## Navegación por rol
Cajero: Vender, Pedidos, Caja e Historial (más lo que sus permisos abran). Dueño: además Inicio, carta,
inventario, reportes, equipo y configuración. Se define solo en `src/lib/navigation.ts`.

## Antes de tocar código
1. Lee la referencia que aplique (abajo) y `src/styles/tokens.css`.
2. Importa componentes desde `@/components/ui` (barril) — no copies su marcado.
3. Al terminar, ejecuta:
   - `npx tsc --noEmit -p .`
   - `npx eslint <archivos>`
   - `node scripts/design-system/qa-check.cjs --strict`
   - `npm run build` + `node scripts/design-system/check-compat.cjs` (Safari 12)

## Componentes autorizados (src/components/ui)
| Necesidad | Usa |
|---|---|
| Página con título/acciones | `Page`, `PageHeader` (title, subtitle, back, actions), `Section` |
| Botones | `Button` (primary · secondary · tinted · plain · danger · danger-tinted · success), `IconButton` (label obligatorio), `ButtonLink`, `buttonClass` (servidor: `@/components/ui/button-class`) |
| Formularios | `FormField` + `Input` / `Select` / `Textarea` / `CurrencyInput` / `SearchInput` / `Checkbox` / `Switch` / `SegmentedControl` / `QuantityControl`; `.ui-form`, `.ui-form-row` |
| Ajustes | `.ui-settings` > `.ui-settings__row` con `Switch` |
| Datos | `DataTable` (+ `renderMobile`), `ListGroup`/`ListRow`, `StatCard` en `.ui-stat-grid`, `KeyValue`, `Chips`, `Tabs`, `Toolbar`, `Pagination`, `Avatar`, `Card` |
| Estados | `LoadingState`, `Skeleton`, `EmptyState`, `ErrorState`, `InlineAlert`, `Badge`, `StatusIndicator`, `ProgressBar` (`usage` para cupos), `Steps` |
| Capas | `Modal`, `AlertDialog`, `Drawer` (foco atrapado, Esc, restauración de foco, bloqueo de scroll) |
| Confirmaciones | `useDialog().confirm/alert` (nunca `window.confirm/alert/prompt`) |
| Avisos | `useToast().success/error/info/warning` |
| Iconos | `Icon` (`IconName`); nunca emojis ni SVG sueltos |
| Estados de cuenta / errores | `AccountStatus` (`src/components/layout`) |
| Límites de plan | `LimitReachedModal` |

## Reglas no negociables
- Colores, tamaños, radios, sombras y espacios **solo** con tokens (`var(--…)`).
- Cada color significa una cosa (tabla de arriba).
- Texto informativo con `--ink` o `--ink-2`; `--ink-3` solo para placeholders/deshabilitado.
- Controles táctiles ≥ 48 px; inputs de 16 px en táctil (evita el zoom de iOS).
- Toda acción destructiva pide confirmación con `useDialog` o `AlertDialog`.
- Todo error de guardado se muestra (toast o `InlineAlert`); nunca solo `console.error`.
- Textos en español de México, tono claro y directo; plural correcto ("1 producto").
- Navegación y accesos: `src/lib/navigation.ts` (`canSee`, `navItemFor`); no dupliques reglas de rol.

## Prohibido
`alert/confirm/prompt` nativos · emojis como iconos · degradados decorativos · `backdrop-filter`
como requisito · colores hex sueltos en TSX/CSS (fuera de `tokens.css`) · nuevos archivos CSS por
página fuera de `src/styles/modules` · `inset`, `aspect-ratio`, `:is()`, `:where()`, `:has()`,
`color-mix()`, `gap` en flex sin `display:flex` en la misma regla (Safari 12) · tocar
`@media print`, `#ticket-root`, `#closing-ticket-root`, `lib/print/*` o `/api/print-agent/*`.

## Referencias
- `references/design-tokens.md` — tokens y cómo elegirlos
- `references/components.md` — API y ejemplos de cada componente
- `references/layouts.md` — Page, AppShell, auth, AccountStatus
- `references/navigation.md` — modelo de navegación y roles
- `references/responsive.md` — anchos de prueba y patrones por tamaño
- `references/accessibility.md` — foco, etiquetas, contraste, movimiento
- `references/safari12.md` — límites de compatibilidad y verificación
- `references/commercial-interfaces.md` — POS, Cocina, Caja, cobro e impresión
