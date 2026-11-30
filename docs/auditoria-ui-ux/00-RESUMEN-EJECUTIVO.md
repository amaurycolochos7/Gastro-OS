# 00 — Resumen ejecutivo: auditoría UI/UX de GastroOS (Fase 01)

**Fecha:** 2026-11-29 · **Commit auditado:** `f27d3d1` (rama `main`) · **Tipo:** inspección de solo lectura (no se modificó código, base de datos, configuración ni despliegue).

## Conclusión en tres frases

GastroOS es funcionalmente completo para operar un restaurante (POS con cuentas y entregas, cocina, caja con arqueo, catálogo, inventario, reportes, equipo, impresión y WhatsApp), pero **no tiene un sistema de diseño**: cada módulo se construyó por separado, con 5 mecanismos de estilo, 3 paletas, 54 tamaños de letra, 9 tipos de modal y ninguna biblioteca de componentes. La experiencia es buena en los flujos más trabajados (cobro, venta completada, cierre de caja) y débil en búsqueda, navegación, consistencia, accesibilidad y pantallas secundarias. Hay **3 problemas críticos** que conviene atender antes o al inicio del rediseño: la pantalla de **Cocina falla en el iPad iOS 12**, el **registro queda cortado sin scroll** en pantallas de 768 px de alto (iPad horizontal y laptops 1366×768) y **el POS carece de búsqueda** y obliga a abrir un modal por cada producto.

## Cifras clave

| | |
|---|---|
| Rutas de interfaz / páginas | 31 / 30 (28 con interfaz) |
| Endpoints de API | 21 |
| Módulos | 19 |
| Componentes React / patrones CSS | 18 / 13 |
| Modales, drawers y diálogos | 30 (+ 15 llamadas a `alert/confirm` nativos) |
| Formularios | 30 |
| Roles | 5 de negocio + 1 de plataforma |
| Hallazgos | 54 (20 inconsistencias) |
| Pantallas verificadas visualmente | 4 de 28 (28 capturas en 7 anchos) — el resto requiere sesión |
| Calificación media (1–10) | Visual 6.0 · Usabilidad 5.5 · Consistencia 4.5 · Responsive 5.6 · Accesibilidad 4.2 · Reutilización 4.1 |

## Hallazgos más importantes

1. **Cocina no funciona en el iPad mini 2** (usa `AudioContext` sin el prefijo de Safari 12; no hay página de error que lo contenga).
2. **Registro cortado** a 1024×768 y 1366×768 sin poder hacer scroll (verificado en capturas).
3. **POS sin búsqueda ni teclado**, con un modal obligatorio por producto.
4. **Órdenes y Caja usan ventanas nativas `alert()`** (Órdenes las usa para todas sus notificaciones).
5. **Navegación:** Reportes y Recetas no tienen enlace; "Mi plan" solo desde el logo; menú de 13 iconos sin texto en tablet; Términos inaccesible desde el registro; enlace "Ver orden" que no abre la orden.
6. **Permisos:** 10 páginas sin guarda propia, overrides que no llegan al menú, y Auditoría e Impresión con reglas de rol distintas entre menú y página.
7. **Riesgos no visuales detectados:** endpoint de pruebas `/api/test-inventory` activo en producción; stock de inventario actualizado sin transacción.
8. **Inconsistencia visual estructural:** paletas paralelas (incluido otro morado en admin y en la pantalla de plan vencido que ve el cliente), bloques CSS duplicados, 260 estilos en línea y variables usadas sin definir.

## Recomendación para la Fase 02

1. Definir tokens completos (color, tipografía, radios, sombras, z-index, controles) partiendo de los 40 existentes, sin cambiar nombres de clase usados por el JSX ni el bloque de impresión.
2. Crear componentes base (Button, Modal/Sheet, FormField, Toast, PageHeader, Card/Stat, Badge, DataTable, Empty/Loading, Icon, SearchInput) y reemplazar `alert/confirm` nativos.
3. Rediseñar el *shell* de navegación (agrupar configuración y reportes, etiquetas en tablet).
4. Abordar POS, Cocina y Registro como prioridad crítica; después Órdenes, Caja, Inventario, Menú e Inicio.
5. Mantener intacto el soporte de Safari 12 y la lógica comercial (ver `11` y `13`).
6. Preparar un entorno de pruebas con datos semilla por rol para completar la evidencia visual.

**Decisiones que corresponden al responsable del producto** (marca única, Tailwind o CSS propio, librería de iconos, agrupación del menú, fusión de reportes, alcance de búsqueda/atajos, zoom): ver `13-PREPARACION-REDISENO.md` §10.

## Índice de entregables

| Archivo | Contenido |
|---|---|
| `01-ARQUITECTURA-ACTUAL.md` | Stack, versiones, carpetas, enrutamiento, auth, roles, estado, layouts, estilos |
| `02-INVENTARIO-COMPLETO-RUTAS.md` | 31 rutas con 13 campos + datos extraídos + redirecciones + verificación HTTP |
| `03-MAPA-NAVEGACION.md` | Mecanismos, árbol, visibilidad por rol, 14 problemas, diagrama Mermaid |
| `04-INVENTARIO-MODULOS.md` | 19 módulos, contraste con la lista solicitada, relaciones |
| `05-AUDITORIA-PANTALLAS.md` | Auditoría de cada pantalla y tabla de inconsistencias |
| `06-INVENTARIO-COMPONENTES.md` | Componentes React, patrones CSS, palancas globales, riesgo |
| `07-SISTEMA-VISUAL-ACTUAL.md` | Colores, tipografía, espaciado, componentes, duplicados |
| `08-AUDITORIA-UX.md` | 17 criterios, flujos comerciales, problemas priorizados, lo que funciona |
| `09-AUDITORIA-RESPONSIVE.md` | Breakpoints, resultados por ancho (ejecución vs código) |
| `10-INTERFACES-SIN-RUTA.md` | Modales, notificaciones, asistentes, condicionales, documentos imprimibles |
| `11-DEPENDENCIAS-Y-RIESGOS.md` | Vínculos interfaz–lógica, qué es seguro rediseñar, riesgos |
| `12-MATRIZ-DIAGNOSTICO.md` | Notas 1–10 por pantalla y prioridad |
| `13-PREPARACION-REDISENO.md` | Qué centralizar, unificar, conservar; decisiones pendientes |
| `14-INVENTARIO-API.md` | 21 endpoints, autenticación, consumidores |
| `15-INFORME-CONSOLIDADO.md` | Documento autónomo con registro de 54 hallazgos y resumen cuantitativo |
| `inventario-rutas.json`, `inventario-componentes.json` | Inventarios legibles por máquina |
| `capturas/` | 28 capturas de pantallas públicas + README con método y faltantes |
