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


## Norma vigente (diciembre de 2026)
Sustituye lo anterior sobre color y letra. La norma completa está en
`.claude/skills/gastroos-apple-design/SKILL.md`: letra del equipo (sin fuentes descargadas), tema claro de
alto contraste, verde = dinero, azul = listo, ámbar = preparando, rojo = deuda/tarde/cancelar, negro y
grises = navegación; botones ≥ 48 px, texto ≥ 16 px, radios cortos y sin sombras.
