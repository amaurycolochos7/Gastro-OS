# Accesibilidad

- Foco visible: anillo `--focus-ring` (foundations.css) en todo control; no lo quites.
- `Modal`/`Drawer`/`AlertDialog`: foco atrapado, Esc, restauración del foco, `aria-modal`,
  `aria-labelledby`; foco inicial en `[data-autofocus]`.
- Cada campo con `FormField` (label asociado por `htmlFor`); errores con texto, no solo color.
- `IconButton` exige `label`; iconos decorativos con `aria-hidden`.
- `Switch` usa `role="switch"` y nombre accesible; filas de ajuste con `<label htmlFor>`.
- `SegmentedControl` y `.choice` usan `role="radiogroup"`/`radio` con `aria-checked`.
- Estados de carga con `role="status"`; errores con `role="alert"`.
- Contraste ≥ 4.5:1 en texto (tokens verificados); `--ink-3` no se usa para información.
- Movimiento: `prefers-reduced-motion` desactiva transiciones (foundations.css).
- Zoom permitido (sin `maximumScale`), inputs de 16 px en táctil.
- Tablas con `caption` (visualmente oculto); columnas de acciones con encabezado `.sr-only`.
- Menú lateral: `aria-current="page"` en el elemento activo y desplazamiento automático a la vista.
