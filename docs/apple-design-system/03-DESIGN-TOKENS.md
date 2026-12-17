# 03 · Design tokens

Archivo: `src/styles/tokens.css` (fuente única). Detalle de uso por grupo:
`.claude/skills/gastroos-apple-design/references/design-tokens.md`.

## Resumen
| Grupo | Tokens |
|---|---|
| Superficies | `--bg` #f5f5f7 · `--surface` #fff · `--surface-2` #f2f2f7 · `--surface-3` #e9e9ef · `--surface-elevated` · `--surface-inverse` #1d1d1f |
| Líneas | `--line` #e5e5ea · `--line-strong` #d1d1d6 · `--line-focus` · `--hairline` |
| Texto | `--ink` #1d1d1f (16.8:1) · `--ink-2` #636366 (6.0:1) · `--ink-3` #8e8e93 (solo placeholder/deshabilitado) |
| Acento | `--accent` #4f46e5 (6.3:1) · `-hover` · `-pressed` · `-soft` · `-soft-hover` · `-ink` · `--on-accent` |
| Estados | `--success` #1e7e34 · `--warning` #9a5b00 · `--danger` #c9182b · `--info` #0062c4 (+ `-fill`, `-soft`, variantes hover) |
| Sobre oscuro | `--accent-on-dark`, `--success-on-dark`, `--info-on-dark`, `--danger-on-dark`, `--warning-on-dark` |
| Tipografía | `--font-system`, `--font-mono`, `--text-2xs…4xl` (11–40 px), `--weight-*`, `--leading-*`, `--tracking-*` |
| Espacio | `--space-1…12` (4–48 px) |
| Radios | `--radius-xs` 6 · `sm` 8 · `md` 12 · `lg` 16 · `xl` 20 · `pill` · `round` |
| Elevación | `--shadow-raised`, `--shadow-float`, `--shadow-modal` |
| Controles | `--control-sm/md/lg/xl` (32/40/48/56), `--touch-target` 44, `--focus-ring` |
| Layout | `--sidebar-w` 248, `--sidebar-w-rail` 76, `--topbar-h` 56, `--content-max`, `--content-narrow`, `--form-max`, `--reading-max`, `--modal-*` |
| Otros | z-index, duraciones, curvas, densidades, áreas seguras (`--safe-*`), `--app-h` |

## Compatibilidad con el código heredado
Los nombres antiguos (`--color-primary`, `--bg-tertiary`, `--text-secondary`, `--spacing-md`,
`--border-radius`, `--font-size-sm`…) siguen definidos como **alias** de los nuevos. Así, todo el
CSS heredado adoptó la identidad nueva sin reescribirse línea por línea.

## Normalización realizada (scripts reejecutables)
| Script | Qué hace |
|---|---|
| `scripts/design-system/normalize-css.py` | Hex → tokens (mapa de ~150 colores), tamaños de letra, radios, sombras; elimina degradados; respeta `@media print`. |
| `scripts/design-system/normalize-tsx-colors.py` | Hex entre comillas en TSX → tokens. |
| `scripts/design-system/tokenize-remaining.py` | Blancos, matices `rgba()` de estado → `*-soft`, variantes hover. |
| `scripts/design-system/prune-css.py` | Elimina reglas cuyas clases ya no usa ningún componente. |

Resultado: 0 hex fuera de tokens en las hojas del sistema; quedan 4 matices `rgba()` de bordes
(admin, impresión, 2 en globals) y las excepciones documentadas en `02-IDENTIDAD-VISUAL.md`.

## Cambios de diciembre de 2026
`--font-system` (GOS Text), `--font-num` (GOS Num), radios 3–10 px, `--radius-switch`, sombras reducidas;
`--radius-switch`; las ventas redefinen la paleta en `html[data-sales]` (`src/styles/modules/sales.css`). La fuente de verdad es `src/styles/tokens.css`. Las fuentes (licencia OFL en
`src/styles/fonts/`) se copiaron al repositorio; no son dependencia de `package.json`.
