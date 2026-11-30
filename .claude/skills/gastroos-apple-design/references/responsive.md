# Responsive

Anchos de verificación obligatorios: 1920, 1440, 1366, 1180, 1024, 768, 390 y 360 px.
Herramienta: `capture.cjs` (Playwright + Edge) mide `scrollWidth > innerWidth` por ruta y cuenta.

| Rango | Shell | Patrón |
|---|---|---|
| ≥ 1181 | barra lateral 248 | tablas completas, rejillas de 3–4 indicadores |
| 769–1180 | riel 76 | POS de 3 columnas compacto (catálogo · orden 360 · cuentas 252) |
| ≤ 768 | barra superior + cajón | `DataTable` → lista (`renderMobile`), POS por pestañas |
| ≤ 560 | — | `.ui-stat-grid` a 2 columnas, filas con acciones en segunda línea |
| ≤ 480 | — | `.ui-form-row` a una columna, `Modal` como hoja inferior |

Reglas:
- Nunca desplazamiento horizontal de página; el que haga falta va dentro de la tabla.
- Alto útil con `--app-h` (no `100vh` en iOS 12).
- Áreas seguras: `env(safe-area-inset-*)` vía tokens `--safe-*`.
- Formularios de acceso hacen scroll; nada se recorta en 1024×600.
- Etiquetas largas: `min-width: 0` + `text-overflow: ellipsis` en filas.
