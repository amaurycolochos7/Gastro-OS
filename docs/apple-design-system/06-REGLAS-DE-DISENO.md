# 06 · Reglas de diseño

1. **Un sistema**: toda interfaz usa `src/components/ui` y tokens. Si falta algo, se agrega al sistema.
2. **Un acento** (`--accent`) para acciones y selección; estados solo para estados.
3. **Planos**: tarjetas con filo de 1 px; sombras solo en capas (modal, menú, toast).
4. **Sin degradados ni emojis**; iconos solo de `Icon`.
5. **Una acción primaria por vista**; destructivas en rojo y siempre con confirmación.
6. **Feedback siempre**: guardar → toast de éxito; fallar → toast o `InlineAlert` con texto útil.
   Nunca solo `console.error`. Nunca `alert/confirm/prompt`.
7. **Carga**: `LoadingState`/`Skeleton`; vacío: `EmptyState` con siguiente paso; error: `ErrorState`.
8. **Formularios**: `FormField` con etiqueta, ayuda y error; Enter envía; botones con `loading`.
9. **Cifras** con `.tabular`; dinero con 2 decimales; plural correcto.
10. **Táctil**: ≥ 44 px; inputs de 16 px en táctil; sin depender de hover.
11. **Copia**: español de México, frases cortas, verbos claros ("Marcar como lista", "Cobrar").
12. **Honestidad**: la interfaz no promete lo que el sistema no hace (se corrigieron "Invitación
    reenviada" sin envío real e "imprime automáticamente" cuando solo imprime a petición).

## Controles de calidad
`node scripts/design-system/qa-check.cjs [--strict]`:
| Chequeo | Tipo |
|---|---|
| `alert/confirm/prompt` nativos | **bloqueante** |
| `var(--x)` sin definir (sin valor de respaldo) | **bloqueante** |
| Hex/rgba fuera de tokens (blanco/negro translúcidos permitidos) | informativo |
| Emojis en interfaz | informativo |
| Archivos con ≥ 5 estilos en línea | informativo |

`node scripts/design-system/check-compat.cjs`: sintaxis ES2019 de los chunks y CSS prohibido para Safari 12.
TypeScript (`tsc`) y ESLint completan la verificación.

## Excepciones permitidas (justificadas)
| Excepción | Archivos |
|---|---|
| Tokens definidos con hex | `src/styles/tokens.css` |
| Sin CSS global disponible | `src/app/global-error.tsx` |
| Colores de marca de terceros | `GoogleSignInButton.tsx`, simulación y burbuja de WhatsApp (`WaPair.tsx`, `whatsapp.module.css`) |
| Contenido de mensajes a clientes (emojis) | `src/lib/whatsapp/templates.ts`, `api/whatsapp/test` |
| Impresión | `@media print`, `lib/print/*`, `TicketPreview.tsx`, `CashClosingPreview.tsx` (estilos en línea del ticket) |
| Estilos en línea dinámicos | alturas de barras, anchos de progreso, colores por estado calculados |
| `theme-color` / manifiesto | `layout.tsx`, `manifest.ts` |
