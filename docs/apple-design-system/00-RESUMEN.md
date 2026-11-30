# 00 · Resumen

GastroOS tiene ahora un **sistema de diseño único** inspirado en el lenguaje Apple (referencia:
`BarberSistem/DESIGN.md`), aplicado a todas las pantallas: acceso, panel, POS, Cocina, Caja,
catálogo, análisis, configuración, administración de plataforma, estados de cuenta y errores.

**Qué cambia para quien usa GastroOS**
- Una sola apariencia: fondo claro, tarjetas planas, un solo color de acento (índigo GastroOS),
  iconos consistentes, sin emojis ni degradados.
- POS más rápido: buscar cualquier producto sin acentos, agregar con un toque, atajos de teclado.
- Menú lateral según el rol (y los permisos personalizados), con las páginas que antes no tenían enlace.
- Avisos claros: confirmaciones y mensajes del sistema en lugar de ventanas del navegador; los
  errores de guardado ahora se ven.
- 16 defectos preexistentes corregidos (ver `15-INFORME-FINAL.md`).

**Qué no cambia**
Precios, planes, cálculos, folios, estados de orden, inventario, pagos, caja, RPCs, RLS, impresión,
WhatsApp y Realtime.

**Estado**
- Rama local `redesign/apple-design-system`; **no** se subió, fusionó ni desplegó.
- Build, TypeScript y compatibilidad Safari 12 (estática) correctos; 280 capturas sin desbordamiento;
  15/15 pruebas funcionales; JS raíz sin cambios y CSS ligeramente menor.
- Pendiente: prueba en iPad físico, impresión y WhatsApp reales, cierre de caja completo.

## Índice
| Doc | Contenido |
|---|---|
| 01 | Skill buscada, referencia usada y reglas adoptadas |
| 02 | Identidad visual antes/después y excepciones |
| 03 | Design tokens y scripts de normalización |
| 04 | Componentes |
| 05 | Layouts y navegación por roles |
| 06 | Reglas de diseño y controles de calidad |
| 07 | Cambios por ruta |
| 08 | Responsive (método y resultados) |
| 09 | Compatibilidad Safari 12 |
| 10 | Accesibilidad |
| 11 | Pruebas funcionales |
| 12 | Matriz de cobertura (generada) |
| 13 | Rendimiento |
| 14 | Riesgos, hallazgos de seguridad y pendientes |
| 15 | Informe final y criterios de aceptación |
| `capturas/` | Antes y después (1366, 1024, 390 px) + informe de 280 capturas |
| `PROMPT-REDISENO.md` | Encargo original |
| `../auditoria-ui-ux/` | Auditoría previa (fase 01) |
