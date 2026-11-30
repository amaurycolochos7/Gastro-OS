# Interfaces comerciales (POS, Cocina, Caja)

Estas pantallas mueven dinero. El rediseño cambia presentación, nunca reglas de negocio.

## Intocable
Cálculos de totales/descuentos/cambio, folios, estados de orden, RPCs, RLS, procesamiento de
inventario, pagos, caja, suscripciones, impresión (contrato ESC/POS, agente, endpoints,
`#ticket-root`, `#closing-ticket-root`, `@media print`, `lib/print/ticket.ts`), WhatsApp, Realtime.

## POS (`src/app/dashboard/pos`)
- Espacio de trabajo a pantalla completa (`app-main--workspace`): catálogo · orden · cuentas abiertas.
- Búsqueda en todo el catálogo sin acentos (`normalizeSearch`), chips de categoría, mosaicos con
  alta rápida (un toque) y botón de personalizar (cantidad + nota, `Modal`).
- Atajos: `/` o Ctrl/⌘+K buscar · F2 abrir cobro. Inactivos al escribir o con una capa abierta.
- Protección de doble toque (120 ms) en el alta rápida; `loading` en botones de cobro.
- Cobro: pantalla de pago y "Venta completada" con cifras de 40 px; impresión solo cuando se pide.
- Cancelar orden: `Modal` crítico con motivo obligatorio.

## Cocina (`src/app/dashboard/kitchen`)
- Fondo oscuro (`--surface-inverse`), tarjetas con prioridad por tiempo (10/20 min).
- Sonido: `createAudioContext()` nunca lanza; estados on/off/no disponible visibles.
- Acciones con verbo claro (`ACTION_LABEL`), áreas ≥ 56 px.

## Caja (`src/app/dashboard/cash`)
- Asistente de cierre en 3 pasos (resumen · arqueo · cierre); solo estilos e iconos del sistema.
- Errores con `toast`/`useDialog`, nunca `alert()`.

## Formularios comerciales
- Importes con `CurrencyInput`; cifras con `.tabular`.
- Acciones destructivas (eliminar, cancelar, anular, reembolsar) con confirmación y motivo cuando aplique.
- Mensajes de error útiles y en español ("No se pudo guardar… Revisa tu conexión").
