# Compatibilidad Safari 12 (iPad mini 2 · iOS 12)

Obligatoria: hay tablets en producción con iOS 12.

## Cadena de build
- `next build --webpack` (Turbopack no transpila su runtime).
- `browserslist` en `package.json`; `transpilePackages` para Supabase en `next.config.ts`.
- `src/polyfills.ts` (core-js) inyectado como primer módulo del entry.
- `postcss/legacy-safari.cjs`: añade fallback de `gap` en flex **solo si `display:flex` y `gap`
  están en la misma regla**. Por eso en rejillas se escribe `grid-gap` y `gap` juntos.
- `--app-h` (script de arranque en `layout.tsx`) sustituye a `100dvh`.

## CSS prohibido
`inset`, `aspect-ratio`, `:is()`, `:where()`, `:has()`, `color-mix()`, `oklch()`, `@property`,
`gap` en flex sin `display:flex` en la misma regla, `scrollIntoView({ … })` con opciones,
`backdrop-filter` como único medio de legibilidad.

## JS
Nada de sintaxis > ES2019 en el bundle final (optional chaining y `??` se transpilan; el
verificador lo comprueba). `AudioContext` → `webkitAudioContext` con fallback que nunca lanza
(Cocina). `localStorage` siempre en `try/catch`.

## Verificación
```bash
npm run build
node scripts/design-system/check-compat.cjs   # acorn ES2019 + búsqueda de CSS prohibido
```
Sin iPad físico, se documenta como limitación; la verificación es estática + navegadores disponibles.
