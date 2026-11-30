# 07 — Sistema visual actual

> Commit `f27d3d1`. Cifras obtenidas con un analizador de CSS sobre `src/app/globals.css` (10 406 líneas) y `src/app/admin/admin.css` (1 682 líneas), más conteos en TSX. Comentarios excluidos.

## Veredicto

**Existe un sistema de *tokens* incipiente (40 variables en `:root`), pero no un sistema de diseño.** Las variables se usan mucho en las pantallas antiguas, pero cada módulo nuevo (POS v2, cobro, caja, admin, suscripción, impresión, WhatsApp) definió su propia paleta, tamaños y componentes. Conviven **cinco mecanismos de estilo** y **al menos tres paletas**. El resultado es una app reconocible en lo general (morado índigo, fondos claros, Inter) pero con detalles que cambian pantalla a pantalla.

## 1. Mecanismos de estilo

| Mecanismo | Dónde | Volumen |
|---|---|---|
| CSS global | `src/app/globals.css` | 10 406 líneas, 1 546 bloques de reglas, 40 variables en `:root` (+2 redefinidas en `≤768px`; las 12 `--pos-*` existen solo dentro de un comentario), 71 selectores repetidos fuera de `@media`, 40 `!important` |
| CSS del admin | `src/app/admin/admin.css` | 1 682 líneas, 246 bloques, prefijo `admin-` (BEM), **0 variables** (no usa los tokens de `:root`), 55 colores hex propios |
| CSS Modules | `printing.module.css`, `whatsapp.module.css` | 59 + 181 líneas |
| styled-jsx | `account/suspended`, `billing/upgrade` | 20 + 46 colores hex |
| Estilos en línea | 26 archivos TSX | **260** `style={{…}}`, **213** colores hex en TSX (POS 23/12, cocina 21/22, órdenes 26, admin 28/43, CashClosingPreview 30, TicketPreview 27) |
| Tailwind | Instalado, sin uso | 0 clases |

## 2. Colores

### 2.1 Tokens definidos (`:root`)

| Grupo | Tokens |
|---|---|
| Primario | `--color-primary #4f46e5` · `--color-primary-hover #4338ca` · `--color-primary-light #6366f1` |
| Secundario / mudo | `--color-secondary #64748b` · `--color-muted #64748b` |
| Estados | `--color-success #16a34a` · `--color-success-light #22c55e` · `--color-warning #d97706` · `--color-warning-light #f59e0b` · `--color-danger #dc2626` · `--color-error #dc2626` (alias) |
| Fondos | `--bg-primary #f8fafc` · `--bg-secondary #ffffff` · `--bg-tertiary #f1f5f9` · `--bg-card #ffffff` · `--bg-input #ffffff` |
| Texto | `--text-primary #0f172a` · `--text-secondary #475569` · `--text-muted #94a3b8` |
| Bordes | `--border-color #e2e8f0` |

Escala de origen: **Tailwind Slate** (#0f172a, #475569, #94a3b8, #e2e8f0, #f1f5f9, #f8fafc) + Indigo 600.

### 2.2 Paletas paralelas (valores directos)

| Paleta | Valores frecuentes | Dónde |
|---|---|---|
| **Gray** (Tailwind Gray, no Slate) | `#111827`×20, `#6b7280`×17, `#e5e7eb`×30, `#374151`, `#9ca3af`, `#f9fafb`, `#f4f6fa` (propio) | POS v2, cobro, cuentas abiertas, caja (`cw-*`) — documentado en el comentario "POS v2 Design tokens" pero nunca convertido a variables |
| **Admin / suscripción** | `#6c5ce7`×30 (morado distinto), `#1a1a2e`×12, `#f8f7ff`, `#f0eeff`, `#8b7ee0`, `#a55eea` | `admin.css`, `billing/upgrade` |
| **Esmeralda** | `#10b981`, `#059669`, `#047857`, `#ecfdf5` | SLA, cambio, venta completada — compite con `--color-success #16a34a` |
| **Rojo** | `#ef4444`, `#dc2626`, `#b91c1c`, `#991b1b`, `#fef2f2`, `#fee2e2`, `#fecaca` | errores mezclando tokens y valores |
| **Ámbar** | `#f59e0b`, `#d97706`, `#b45309`, `#92400e`, `#fef3c7`, `#fde68a` | cocina, advertencias |
| **Índigo claro** | `#818cf8`×10, `#eef2ff`, `#c7d2fe` | estados activos |

- **77 colores hex distintos** en `globals.css` (343 usos) + **85 `rgba()` distintos**; **55 hex distintos** en `admin.css`.
- Colores de gráficas: no hay paleta; las barras de Reportes usan el primario y los verdes/rojos en línea.
- **Variables usadas pero no definidas** (caen al valor inicial o al *fallback*): `--font-size-md` (2 usos), `--bg-hover`, `--color-primary-dark`, `--shadow-xl`, `--color-text-muted`, `--admin-border`, `--bg-page`, `--color-text`.
- **Modo oscuro:** no existe (ninguna `prefers-color-scheme`).

## 3. Tipografía

| Aspecto | Hallazgo |
|---|---|
| Familia | Inter vía `next/font/google` (`--font-sans`), declarada también en `:root` y repetida literal en `.pos-layout-v2` y admin. Monoespaciadas ad hoc: `monospace`, `ui-monospace, Menlo, Consolas`, `'SF Mono','Fira Code','Consolas'` |
| Escala definida | `--font-size-xs .75rem` · `sm .875rem` · `base 1rem` · `lg 1.125rem` · `xl 1.25rem` · `2xl 1.5rem` · `3xl 1.875rem` |
| Uso real | **54 valores de `font-size` distintos** en `globals.css`: tokens (≈200 usos) mezclados con `14px`×26, `12px`×20, `16px`×14, `15px`×10, `10px`×9, `11px`, `13px`, `17px`, `19px`, `0.7rem`, `0.72rem`, `0.65rem`, `0.95rem`, `1.1rem`, `1.35rem`, `40px`, `44px`… **19 valores** más en `admin.css` (todos en `rem` fraccionarios: `0.82rem`, `0.78rem`, `0.68rem`…) |
| Pesos | 600×103, 700×80, 500×42, 800×15, 400×3, 300×1 (+ `650` en admin) |
| Interlineado | 1.4, 1.3, 1.5, 1, 1.2, 1.1 — sin token |
| Jerarquía de títulos | No estandarizada: `h1.page-title`, `h1.menu-title`, `h1.dashboard-title`, `h1` suelto, `h2.auth-card-title`, `h2.modal-title`, `h3.modal-title` (Recetas, Equipo), `h2` en línea (Cocina). En POS y Caja-con-turno no hay título de página |
| Legibilidad | Abundan 10–12 px en etiquetas, badges y metadatos (especialmente en tablas y tarjetas de cuentas abiertas); en tablet se subieron tamaños solo en el POS |

## 4. Espaciado y dimensiones

| Aspecto | Hallazgo |
|---|---|
| Escala | `--spacing-xs 4` · `sm 8` · `md 16` · `lg 24` · `xl 32` (en ≤768 px `lg` pasa a 16 y `xl` a 24) |
| Uso | Muy usada (`--spacing-md`×210, `sm`×165, `lg`×93, `xs`×60, `xl`×26) pero con **93 valores de `padding` distintos** y **19 de `gap`** (valores directos 6, 8, 10, 12, 14 px) |
| Radios | Tokens `8px` y `12px` + **21 valores distintos**: 10, 14, 16, 18, 20, 24, 999, 50%, 4, 6, 9, 11 px |
| Sombras | 3 tokens (`sm`, `md`, `lg`) + **50 `box-shadow` distintos**; `--shadow-xl` usado sin definir |
| Anchos máximos | Por página (`max-width` 400/420/480/500/540/800/880/900 px), sin contenedor común |
| Alturas | `100vh`, `100dvh`, `calc(100vh - 80px)`, `calc(var(--app-h,100vh) - 20px)`, `height:100vh` en línea (Cocina) |
| Z-index | 1, 2, 90, 100, 199, 200, 1000, 9999, 10000 (globals) + 900, 910, 950, 1000 (admin) — sin escala |
| Breakpoints | 768 (×15 max / ×3 min-769 / ×1 min-768), 480 (×5), 640 (×2), 1200 (×1), 769–1180 (tablet, solo POS), `(max-width:768px) and (max-height:700px)`, `(hover:none)`, `print`; admin: 768 y 600 |
| Densidad | Alta en POS, cuentas abiertas, admin y tablas; baja en Inicio, Plan y formularios de configuración |

## 5. Componentes visuales

| Componente | Estado |
|---|---|
| Botones | Base `.btn` con 5 variantes y 2 tamaños, pero ≥12 familias paralelas y 10 usos sin la clase base (ver `06`) |
| Inputs | `.form-input` (definido 3 veces) + 8 estilos propios; altura variable (34–64 px) |
| Selectores | `<select class="form-input">` nativo; sin estilo propio de flecha |
| Checkbox / toggles | `.toggle-label` (checkbox), `Switch` (WhatsApp), checkbox nativo (registro, impresión) |
| Tablas | 5 tablas, 4 estilos; solo Auditoría tiene versión móvil |
| Tarjetas | `.card` + 10 variantes |
| Badges | 10 variantes (rol, estado, auditoría, plan, admin, SLA, servicio, producto, caja, pills) |
| Navegación | Sidebar 60 px icono + hover; drawer móvil; header admin |
| Modales | 9 implementaciones (ver `10-INTERFACES-SIN-RUTA.md`) |
| Gráficas | Solo barras CSS en Reportes y barras de progreso en Plan |
| Iconografía | 155 SVG en línea (trazo 1.5–2, estilo Lucide, tamaños 14–80 px), 11 `Icon*` del admin, emojis (🚫, ✓, ✕, ×, ‹, ›), iconos de texto (`$`, `#`, `*`, `--`) en Analítica |
| Animaciones | 27 `@keyframes` en globals (con `spin` ×3, `pulse` ×2, `modalSlideUp` ×2 duplicados) + 6 en admin |

## 6. Valores repetidos, contradicciones y *hardcode*

1. **Bloques duplicados:** `.inventory-*` definido 4 veces, `.modal-overlay/.modal-content/.modal-header/.form-input/.form-hint` 3 veces, `.sidebar`, `.pos-*` y `.empty-state` 2 veces; el último bloque gana por orden de aparición, lo que hace frágil cualquier edición.
2. **Dos grises:** Slate (tokens) frente a Gray (POS v2/cobro); en pantalla son casi iguales, pero producen bordes y textos ligeramente distintos entre paneles contiguos.
3. **Dos morados de marca:** `#4f46e5` (app) y `#6c5ce7` (admin y página de plan vencido, que ve el cliente final).
4. **Dos verdes de éxito:** `#16a34a` (token) y `#10b981`/`#047857` (esmeralda).
5. **Unidades mezcladas:** `px`, `rem` y tokens en el mismo componente.
6. **`!important` ×40**, muchos para forzar `display` en `.desktop-only/.mobile-only` y en impresión.
7. **Comentarios de diseño sin aplicar:** el bloque "POS v2 Design tokens" documenta `--pos-*` que nunca se declararon como variables.

## 7. ¿Hay sistema de diseño?

**No.** Hay tokens básicos y un conjunto de clases globales reutilizables, pero:
- no hay componentes base, ni documentación, ni reglas de uso;
- cada módulo reciente se construyó de forma independiente (POS v2, `cw-*`, `pay-*`/`done-*`, admin, styled-jsx, CSS Modules);
- los tokens no cubren radios intermedios, sombras grandes, z-index, interlineado, tamaños de control ni colores de estado suaves (fondos *-50/-100*).

Un rediseño puede apoyarse en lo existente: ampliar los tokens de `:root`, convertir las paletas paralelas a variables y consolidar las familias de botones, modales, campos y tarjetas.
