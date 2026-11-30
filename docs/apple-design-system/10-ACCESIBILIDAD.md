# 10 · Accesibilidad

## Implementado
- **Contraste**: tokens de texto ≥ 4.5:1 (`--ink` 16.8, `--ink-2` 6.0, `--accent` 6.3, estados ≥ 5.1).
- **Foco**: anillo visible `--focus-ring` en todos los controles.
- **Capas**: `Modal`, `Drawer`, `AlertDialog` con foco atrapado, Esc, restauración de foco,
  `aria-modal`, `aria-labelledby`, foco inicial `[data-autofocus]`, bloqueo de scroll del fondo.
- **Formularios**: etiquetas asociadas (`FormField`), ayuda y error en texto; Enter envía.
- **Botones de icono**: `IconButton` exige `label`; iconos decorativos `aria-hidden`.
- **Controles**: `Switch` con `role="switch"`; `SegmentedControl` y opciones de onboarding con
  `radiogroup`/`radio` + `aria-checked`.
- **Estados**: carga con `role="status"` y `aria-live`; error con `role="alert"`.
- **Tablas**: `caption` oculto visualmente, encabezado `.sr-only` en columnas de acciones.
- **Navegación**: `aria-current="page"`, `aria-label` en navegaciones, elemento activo visible.
- **Zoom** permitido (se quitó `maximumScale`/`userScalable`), inputs de 16 px en táctil.
- **Movimiento**: `prefers-reduced-motion` reduce transiciones.
- **Diálogos nativos**: 0 (`qa-check` lo bloquea).

## Verificado
- Prueba F09: el modal de alta de empleado recibe el foco inicial en el primer campo y cierra con Esc.
- Prueba F08: el panel de Auditoría abre y cierra con Esc.

## Pendiente
- Auditoría con lector de pantalla real (VoiceOver en iPad, NVDA en Windows).
- Revisión de orden de tabulación en el POS completo con teclado físico.
- `admin/businesses` conserva marcado propio (normalizado en estilo, no reestructurado).
