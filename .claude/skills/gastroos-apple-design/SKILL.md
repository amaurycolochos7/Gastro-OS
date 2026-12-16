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
Fondo claro, superficies blancas planas con filo de 1 px, **un solo acento**
(`--accent`), jerarquía por tamaño y peso, áreas táctiles ≥ 44 px, sin
degradados ni sombras decorativas, iconos lineales de 1.75 px.

## Tipografía, geometría y texto (norma desde diciembre de 2026)
- Letra propia autoalojada (`src/styles/fonts.css`): **Atkinson Hyperlegible Next** para texto (`--font-system`)
  y **Archivo semicondensada** para números de pedido e importes (`--font-num`, clase `.num`). Sin CDN.
  No usar Inter, Space Grotesk ni similares. El ticket impreso conserva su propia letra.
- Radios cortos (`--radius-xs` a `--radius-xl`: 3 a 10 px). Sin píldoras salvo el interruptor (`--radius-switch`).
- Listas con reglas finas antes que tarjetas; jerarquía por tamaño y peso; sin sombras ni adornos.
- Sin rótulos en mayúsculas espaciadas, sin separadores punteados decorativos, sin el mismo icono repetido
  en cada producto.
- Textos cortos y llanos, como habla alguien en el puesto («Debe $95», «Cambio entregado»). Sin eslóganes.

## Modo Food truck · Una persona (`html[data-mode="truck"]`)
- Paleta por tokens: tinta verde profunda, fondos claros cálidos, petróleo para actuar, **lima solo sobre
  oscuro** y ámbar para saldos.
- Estilos en `src/styles/modules/truck.css` (`tk-*`); piezas en `src/app/dashboard/truck` y `TruckBar`.
- Acción principal de 56–60 px con verbo, cliente o importe. La preparación y el saldo se muestran aparte.
- No pongas `color` ni `font` en un selector `.tk button`: taparía los colores de `Button`.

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
- Un acento. Los colores de estado (success/warning/danger/info) solo comunican estado.
- Texto informativo con `--ink` o `--ink-2`; `--ink-3` solo para placeholders/deshabilitado.
- Controles táctiles ≥ 44 px; inputs de 16 px en táctil (evita el zoom de iOS).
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
