# 01 · Skill y referencias

## Búsqueda de la skill "Apple Design"

El encargo pedía localizar una skill de diseño Apple usada en BarberSistem. Se buscó en:

| Ubicación | Resultado |
|---|---|
| `~/.claude/skills/` | Skills genéricas (design-review, design-html, frontend-design…). Ninguna "Apple Design". |
| `~/.agents/skills/` | `frontend-design`, `claude-design-hyperframes`, etc. Ninguna "Apple Design". |
| `~/.codex/skills/` | Solo skills de sistema. |
| `BarberSistem/.claude`, `.agents`, `.codex` | No existen. |
| `BarberSistem-snapshots/` | Sin `SKILL.md`. |
| `BarberSistem/DESIGN.md` | **Encontrado**: lenguaje visual de BarberSistem basado en el `DESIGN.md` público de Apple de la colección *awesome-design-md* (análisis de terceros, **no** un recurso oficial de Apple). |

**Conclusión:** no existe una skill con formato `SKILL.md` llamada Apple Design. La referencia real es
`C:\Users\Amaury\.gemini\antigravity\scratch\BarberSistem\DESIGN.md`. Se usó como referencia
principal **solo de lectura**; BarberSistem no se modificó.

## Reglas adoptadas de la referencia

| Regla de DESIGN.md | Adopción en GastroOS |
|---|---|
| Un solo color de acento | Sí. Se conserva el **índigo GastroOS `#4f46e5`** como acento (la referencia usa azul `#0066cc`; el encargo permite conservar la identidad existente). El morado del admin `#6c5ce7` se unificó al mismo acento. |
| Plano: filo de 1 px, sin sombras en tarjetas | Sí (`--hairline`). Sombra solo en capas (modales, menús, toasts). |
| Sin degradados decorativos | Sí: 40 degradados eliminados (37 automáticos + 3 manuales). |
| Jerarquía por tamaño y peso; nunca 500 | Parcial: 400/600/700; 500 se reserva a controles compactos (documentado). |
| Cápsula solo para acciones; tarjetas redondeadas | Radios 12 (controles), 16 (tarjetas), 20 (hojas). Cápsula en chips, búsqueda, badges. |
| Áreas táctiles de 44 px | Sí (`--touch-target`, controles 40/48/56). |
| Cuerpo de 17 px | Controles principales 17 px; contenido 15 px por densidad de un POS (excepción documentada). |
| Barra con desenfoque | No se usa como requisito (Safari 12 / rendimiento en iPad mini 2); barras opacas. |
| Excepciones de estado (rojo/ámbar) | Sí, ampliadas con verde/azul para estados de pedido y caja. |

## Skill propia creada
`.claude/skills/gastroos-apple-design/` (`SKILL.md` + 8 referencias). `CLAUDE.md` y `AGENTS.md`
en la raíz obligan a consultarla antes de cualquier cambio de frontend.
