# Interfaces comerciales (POS, Cocina, Caja)

Estas pantallas mueven dinero. El rediseño cambia presentación, nunca reglas de negocio.

## Intocable
Cálculos de totales/descuentos/cambio, folios, estados de orden, RPCs, RLS, procesamiento de
inventario, pagos, caja, suscripciones, impresión (contrato ESC/POS, agente, endpoints,
`#ticket-root`, `#closing-ticket-root`, `@media print`, `lib/print/ticket.ts`), WhatsApp, Realtime.

## Ventas (`src/app/dashboard/pos`)
- Una sola pantalla: pedidos, carta y cuenta (`pv-*` en `modules/sales.css`). Ver `SKILL.md`.
- 700 a 999 px: pedidos arriba; bajo 700 px: Vender / Pedidos y la barra «Ver pedido».
- Pedidos: Listos · Preparando · Entregados por cobrar; un botón con el siguiente paso y «Más».
- Modificar un pedido usa la misma pantalla con la diferencia («cobrar»/«devolver») calculada; quitar pide motivo.
- Protección de doble toque al agregar y en la hoja de cobro; `loading` al cobrar.
- Caja se abre con el botón «Caja» de la barra; «‹ Vender» regresa sin perder el borrador.
- Cancelar pedido: `Modal` crítico con motivo obligatorio y qué pasa con lo pagado.

## Cocina (`src/app/dashboard/kitchen`)
- Fondo oscuro (`--surface-inverse`), tarjetas con prioridad por tiempo (10/20 min).
- Sonido: `createAudioContext()` nunca lanza; estados on/off/no disponible visibles.
- Acciones con verbo claro (`ACTION_LABEL`), áreas ≥ 56 px.
- Lo agregado lleva «Nuevo»; lo quitado, «Ya no:» tachado.

## Caja (`src/app/dashboard/cash`)
- Asistente de cierre en 3 pasos (resumen · arqueo · cierre); solo estilos e iconos del sistema.
- Errores con `toast`/`useDialog`, nunca `alert()`.

## Formularios comerciales
- Importes con `CurrencyInput`; cifras con `.tabular`.
- Acciones destructivas (eliminar, cancelar, anular, reembolsar) con confirmación y motivo cuando aplique.
- Mensajes de error útiles y en español ("No se pudo guardar… Revisa tu conexión").
