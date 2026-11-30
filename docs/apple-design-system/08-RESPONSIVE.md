# 08 · Responsive

## Método
`scripts/design-system/e2e/capture.cjs` (Playwright + Edge, sin cabeza) inicia sesión con cada
cuenta de prueba, recorre sus rutas y por cada pantalla registra: URL final, estado HTTP, si
`scrollWidth > innerWidth` (desbordamiento horizontal) y errores de consola/página.

Anchos: **1920×1080, 1440×900, 1366×768, 1180×820, 1024×768, 768×1024, 390×844, 360×780**
(táctil activado ≤ 1180, móvil ≤ 768). Cuentas: público, propietario, cajero, cocina, inventario,
mostrador, plataforma, suspendido, vencido, eliminado, sin términos, nuevo.

## Resultado final
| Métrica | Valor |
|---|---|
| Pantallas capturadas | **280** (35 rutas × 8 anchos) |
| Con desbordamiento horizontal | **0** |
| Con errores de página | **0** (solo el 404 esperado de `/no-existe`; en local, el WebSocket de Realtime falla de forma intermitente) |

Informe completo: `capturas/despues/report.json`. En el repositorio se guardan las capturas de
1366, 1024 y 390 px (mismos anchos que `capturas/antes/`) para comparar; el resto se verificó y no se
versiona para no inflar el repositorio.

## Ajustes hechos tras revisar las capturas
- Inicio y otras: indicadores a 2 columnas en teléfono (antes uno por fila).
- Inventario: la existencia se mantiene en la primera línea en teléfono.
- Admin: barra superior usable en 390 px (antes "Salir" se cortaba).
- Caja: un solo borde en el importe y el chevron ya no tapa la cifra.
- Fechas: "Lunes, 30 de noviembre" (antes "30 De Noviembre" por `text-transform`).
- Menú lateral: el elemento activo se desplaza a la vista en pantallas bajas.

## Revisión previa al despliegue (iPad mini 2 y teléfonos)
Anchos útiles reales: **1024×704** y **768×954** (iPad mini 2 con la barra de Safari), **390×844**, **375×667**, **360×740**.
175 pantallas, 0 desbordamientos, 0 errores. Ajustes:
- Cocina: el folio ya no se parte en dos líneas; si no cabe junto al tiempo, el tiempo baja de línea.
- Inicio (teléfono): accesos rápidos en dos columnas.
- Caja (teléfono): estado y "Cerrar caja" en una fila; Apertura/Entradas/Salidas lado a lado.
- Indicadores (teléfono): con número impar, el último ocupa la fila completa.
- Órdenes (lista): sin "· —" cuando la orden no tiene mesa ni cliente.
- Admin: "Exportar CSV" en una línea.

## Patrones por tamaño
Ver `.claude/skills/gastroos-apple-design/references/responsive.md`.

## POS en teléfono (30-nov-2026)
Flujo de una pantalla a la vez: **Productos → Ver orden → Enviar → Abiertas**.
- Corregido: una regla base del sistema (`.pos-layout-v2 > .pos-products { display: flex }`) dejaba el
  catálogo siempre visible, y Orden/Abiertas quedaban en la mitad inferior. Una regla heredada además
  limitaba la Orden a `max-height: 45vh`.
- Productos: barra fija "Ver orden · N productos · total" al pie cuando hay productos.
- Orden: "‹ Agregar productos" arriba; botones de envío y cobro con alto real (antes se aplastaban).
- Al enviar o guardar la orden se pasa a Abiertas, donde aparece la orden; "Nueva venta" vuelve a Productos.
- Personalizar un producto ya no salta a la Orden: se sigue agregando desde el catálogo.
- Avisos del POS con el componente del sistema, por encima de las pestañas.
- Prueba `pos-mobile-flow.cjs`: 27/27 en 412×860, 375×667 y 360×740.
