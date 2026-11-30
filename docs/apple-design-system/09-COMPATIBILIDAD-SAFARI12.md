# 09 · Compatibilidad Safari 12

Objetivo: iPad mini 2 (A1489) con iOS 12 / Safari 12, en producción.

## Medidas
| Riesgo | Medida |
|---|---|
| Sintaxis moderna en el bundle | `next build --webpack`, `browserslist`, `transpilePackages` (Supabase), `polyfills.ts` |
| `gap` en flex no soportado | `postcss/legacy-safari.cjs` añade márgenes de respaldo cuando `display:flex` y `gap` están en la misma regla; rejillas con `grid-gap` + `gap` |
| `100vh` en iOS | `--app-h` calculado por el script de arranque |
| CSS no soportado | prohibido `inset`, `aspect-ratio`, `:is()`, `:where()`, `:has()`, `color-mix()` |
| `AudioContext` | `webkitAudioContext` + `try/catch` (Cocina) |
| `scrollIntoView({…})` | cálculo manual de `scrollTop` en el menú lateral |
| `localStorage` | siempre en `try/catch` (riel del menú, aviso de novedades) |
| `navigator.clipboard` | `try/catch` con mensaje de respaldo (Auditoría, WhatsApp, Impresión) |
| `<details>` | soportado en Safari 12 (marcador nativo oculto con `::-webkit-details-marker`) |
| `display: contents` (KeyValue) | soportado desde Safari 11.1 |

## Verificación realizada
`node scripts/design-system/check-compat.cjs` tras cada build: **79 chunks JS y 6 CSS, 0 problemas**
(análisis con acorn en modo ES2019 + búsqueda de CSS prohibido).

## Limitación
No se dispuso de un iPad físico con iOS 12 durante esta fase. La verificación es estática y con
Edge (Chromium) en anchos de tablet. **Pendiente**: prueba manual en el iPad A1489 antes de
publicar (ver `14-RIESGOS-Y-PENDIENTES.md`).
