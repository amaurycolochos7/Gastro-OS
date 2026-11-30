# GastroOS — instrucciones para agentes

## Frontend (obligatorio)
Antes de crear o modificar cualquier pantalla, componente, modal, estilo o texto de interfaz,
consulta la skill **`.claude/skills/gastroos-apple-design/SKILL.md`** y sus referencias.
No se permiten estilos, colores, iconos ni modales propios por página: si algo falta, se agrega al
sistema de diseño (`src/components/ui`, `src/styles`). Documentación: `docs/apple-design-system/`.

Antes de entregar cambios de frontend:
`npx tsc --noEmit -p .` · `node scripts/design-system/qa-check.cjs --strict` ·
`npm run build` + `node scripts/design-system/check-compat.cjs` (Safari 12 / iPad iOS 12).

## No tocar sin autorización explícita
Autenticación, RLS, RPCs, esquema de base de datos, folios, estados de orden, cálculos, inventario,
pagos, caja, suscripciones, contrato de impresión (`lib/print/*`, `/api/print-agent/*`,
`#ticket-root`, `#closing-ticket-root`, `@media print`), WhatsApp y Realtime.
