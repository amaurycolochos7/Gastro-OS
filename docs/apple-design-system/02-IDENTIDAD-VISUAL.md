# 02 · Identidad visual

## Antes
- Tres sistemas en paralelo: variables de `globals.css` (índigo + grises), estilos en línea con
  hex sueltos (morado `#6c5ce7` en admin y "plan vencido", degradados oscuros en estados de cuenta)
  y `styled-jsx` en suspensión/plan.
- 40 degradados, emojis como iconos (🚫 ⚠️ 📍 🛵 💵 …), tipografía Inter cargada por `next/font`,
  panel de acceso con fotografía de stock, cabecera de admin oscura con título invisible.

## Después
- **Fondo** parchment `#f5f5f7`, **superficies** blancas con filo de 1 px.
- **Acento único** índigo `#4f46e5` para lo que se puede tocar y la selección.
- **Estados**: verde (cobrado/listo), ámbar (pendiente/bajo), rojo (agotado/peligro), azul (informativo),
  siempre en pares texto accesible + fondo suave.
- **Tipografía del sistema**: SF en Apple, Segoe en Windows; sin descarga de fuentes.
- **Iconos**: un solo conjunto lineal (`Icon`, ~80 glifos, trazo 1.75 px, rejilla de 24).
- **Superficies oscuras** solo donde aportan: Cocina (lectura a distancia) y panel de acceso.
- **Movimiento** breve (120–240 ms) y desactivable con `prefers-reduced-motion`.

## Excepciones de color documentadas
| Dónde | Por qué |
|---|---|
| Burbuja de vista previa de WhatsApp (`--wa-bubble`) | Reproduce el color real de WhatsApp para que el dueño vea cómo llegará el mensaje. |
| Simulación del celular en "Conectar WhatsApp" | Imita la pantalla de WhatsApp paso a paso. |
| Logotipo de Google | Colores oficiales de la marca. |
| `global-error.tsx` | Se muestra sin CSS global; usa valores equivalentes a los tokens. |
| Impresión (`@media print`, `lib/print/*`) | Contrato de impresión: no se tocó. |


## Tipografía, geometría y texto (norma desde diciembre de 2026)
- Letra propia autoalojada (`src/styles/fonts.css`): **Atkinson Hyperlegible Next** para texto (`--font-system`)
  y **Archivo semicondensada** para números de pedido e importes (`--font-num`, clase `.num`). Sin CDN.
  No usar Inter, Space Grotesk ni similares. El ticket impreso conserva su propia letra.
- Radios cortos (`--radius-xs` a `--radius-xl`: 3 a 10 px). Sin píldoras salvo el interruptor (`--radius-switch`).
- Listas con reglas finas antes que tarjetas; jerarquía por tamaño y peso; sin sombras ni adornos.
- Sin rótulos en mayúsculas espaciadas, sin separadores punteados decorativos, sin el mismo icono repetido
  en cada producto.
- Textos cortos y llanos, como habla alguien en el puesto («Debe $95», «Cambio entregado»). Sin eslóganes.

## Modo Food truck · Una persona (`html[data-mode="truck"]`)
- Paleta por tokens: tinta verde profunda, fondos claros cálidos, petróleo para actuar, **lima solo sobre
  oscuro** y ámbar para saldos.
- Estilos en `src/styles/modules/truck.css` (`tk-*`); piezas en `src/app/dashboard/truck` y `TruckBar`.
- Acción principal de 56–60 px con verbo, cliente o importe. La preparación y el saldo se muestran aparte.
- No pongas `color` ni `font` en un selector `.tk button`: taparía los colores de `Button`.

Las reglas anteriores sobre tipografía del sistema y radios grandes quedan reemplazadas por estas.
