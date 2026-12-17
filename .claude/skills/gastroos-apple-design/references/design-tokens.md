# Design tokens

Archivo único: `src/styles/tokens.css`. Los nombres antiguos (`--color-primary`, `--bg-tertiary`,
`--text-secondary`, `--spacing-md`, …) existen como **alias** para el código heredado; el código
nuevo usa los nombres nuevos.

## Color
| Grupo | Tokens | Uso |
|---|---|---|
| Fondos | `--bg`, `--surface`, `--surface-2`, `--surface-3`, `--surface-elevated`, `--surface-inverse` | página, tarjetas, agrupados, relleno de controles, capas, bloques oscuros (Cocina) |
| Líneas | `--line`, `--line-strong`, `--line-focus`, `--hairline` (sombra de 1 px) | separadores, bordes de campos, foco |
| Texto | `--ink`, `--ink-2`, `--ink-3`, `--ink-inverse` | principal, secundario, placeholder/deshabilitado |
| Acento | `--accent`, `--accent-hover`, `--accent-pressed`, `--accent-soft`, `--accent-soft-hover`, `--accent-ink`, `--on-accent` | navegación, selección y acciones generales (negro) |
| Estados | `--success|warning|danger|info` (texto), `-fill` (puntos/rellenos), `-soft` (fondos), `--danger-hover`, `--success-hover`, `--danger-soft-hover`, `--warning-fill-hover` | un significado cada uno: success dinero, info listo, warning preparando, danger deuda/tarde/cancelar |
| Sobre oscuro | `--accent-on-dark`, `--success-on-dark`, `--info-on-dark`, `--danger-on-dark`, `--warning-on-dark` | toast y panel oscuro de acceso |

Contraste verificado: `--ink-2` 7:1, `--success` 5.4:1, `--danger` 5.9:1, `--info` 6.6:1, `--warning` 7:1 sobre blanco.

## Tipografía
`--font-system` (letra del equipo: -apple-system, Segoe UI, Roboto; `--font-num` igual). Escala:
`--text-2xs` 11 · `xs` 12 · `sm` 14 · `base` 16 · `md` 17 · `lg` 20 · `xl` 24 · `2xl` 28 · `3xl` 32 · `4xl` 40.
Pesos: 400 texto, 600 títulos/botones, 700 solo cifras grandes, 500 solo controles compactos.
`--tracking-tight` desde 17 px; `--tracking-display` en títulos grandes. Cifras: clase `.tabular`.

## Espacio, forma y elevación
- Espacio: `--space-1..12` (4 → 48 px, múltiplos de 4).
- Radios: `--radius-xs` 3 · `sm` 4 · `md` 6 (campos, botones) · `lg` 8 · `xl` 10 (hojas) · `pill` 4; `--radius-switch` solo para el interruptor.
- Elevación: `--shadow-raised` (mínima), `--shadow-float` (popovers), `--shadow-modal` (capas). Tarjetas: `--hairline`, sin sombra.
- Controles: `--control-sm` 32 · `md` 40 · `lg` 48 · `xl` 56; `--touch-target` 44.
- Layout: `--sidebar-w` 248, `--sidebar-w-rail` 76, `--topbar-h` 56, `--content-max` 1200, `--content-narrow` 760, `--form-max` 560, `--reading-max` 720.

## Cómo elegir
1. ¿Es estado? usa el par texto/soft del estado. ¿Es acción principal? `--accent`. ¿Lo demás? neutros.
2. Un color nuevo requiere un token nuevo en `tokens.css` con comentario de uso y contraste.
3. Scripts: `normalize-css.py` / `normalize-tsx-colors.py` / `tokenize-remaining.py` convierten valores sueltos.
