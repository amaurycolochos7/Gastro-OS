# 13 — Preparación para un futuro sistema de diseño

> Este documento **no** propone una identidad visual, paleta ni librería. Solo indica qué debe unificarse, qué conservar y qué obstáculos existen, con base en los hallazgos de `05`–`12`.

## 1. Componentes que deben centralizarse

| Componente | Sustituye a | Pantallas beneficiadas | Orden sugerido |
|---|---|---|---|
| **Button** (variantes primaria, secundaria, fantasma, peligro, icono; tamaños s/m/l/táctil; estado cargando) | `.btn*` + 12 familias paralelas + 10 usos sin `.btn` | Todas | 1 |
| **Modal / Dialog / Sheet** (encabezado, cuerpo, pie, tamaños, hoja inferior en móvil, cierre con `Esc`, foco atrapado) | 9 implementaciones + 6 botones de cierre + `alert/confirm` nativos | 31 diálogos | 1 |
| **FormField** (label, input, prefijo `$`, ayuda, error) + **Input**, **Select**, **Textarea**, **Checkbox**, **Switch** | `.form-*` (definido 3 veces) + 8 inputs propios + `Switch` local | Todos los formularios | 1 |
| **PageHeader** (título, subtítulo, volver, acciones) | 6 encabezados y 2 "volver" | Todas las privadas | 2 |
| **Card** y **StatCard/KPI** | `.card` + 10 variantes de tarjeta, 5 de KPI | Inicio, Caja, Reportes, Analítica, Plan, Inventario | 2 |
| **Badge / Pill / StatusDot** | 10 variantes | Equipo, Auditoría, Plan, Admin, POS, Impresión, WhatsApp | 2 |
| **DataTable** con modo lista en móvil (patrón de Auditoría) | 4 estilos de tabla | Analítica, Equipo, Auditoría, Impresión, WhatsApp, Órdenes | 2 |
| **EmptyState**, **LoadingState** (skeleton/spinner) | 7 vacíos, 6 cargas | Todas | 2 |
| **Toast** global | `.toast`, `.admin-toast`, `alert()` en Órdenes y Caja | POS, Órdenes, Caja, Admin, Configuración | 1 |
| **SegmentedControl** | `.pos-service-toggle`, `.pay-segment`, `.discount-type-*` | POS, cobro | 3 |
| **Icon** (un set único) | 155 SVG en línea, 11 `Icon*`, objeto `Icons`, emojis, iconos de texto | Todas | 2 |
| **SearchInput** (no existe) | — | POS, Menú, Inventario, Órdenes, Equipo | 2 |
| **PrintTemplate** compartida (contenido común entre HTML y ESC/POS) | TicketPreview, CashClosingPreview, `lib/print/ticket.ts` | Ventas, Caja | 3 (riesgo alto) |

## 2. Layouts que deben unificarse

| Layout | Situación | Debe cubrir |
|---|---|---|
| **AuthLayout** | Split (4 pantallas) vs tarjeta centrada (verify, onboarding, términos) vs pantallas de estado (blocked, suspended, upgrade) con 3 técnicas de estilo | Acceso, alta, legales, estado de cuenta; corregir scroll en pantallas bajas |
| **AppShell** | Sidebar 60 px + header móvil; admin con header superior propio | Navegación agrupada (Operación / Catálogo / Reportes / Configuración), etiquetas visibles en tablet, área de cuenta y plan visible, acceso a admin para administradores |
| **PageLayout** (contenido estándar) | 12 contenedores distintos | Ancho máximo, encabezado, barra de filtros, contenido, paginación |
| **WorkspaceLayout** (pantalla completa operativa) | POS y Cocina (y Caja en uso) | Ocupar toda la altura real (`--app-h`), sin padding del shell, modo pantalla completa |

## 3. Estilos que deben convertirse en variables globales

- **Paletas paralelas** → tokens: escala Gray del POS (`#111827`, `#6b7280`, `#e5e7eb`, `#f4f6fa`…), esmeralda de éxito, ámbar de advertencia, rojos y fondos suaves de estado, morado del admin (decidir si se elimina).
- **Radios**: hoy 21 valores → escala corta (p. ej. 4 tamaños + pastilla + círculo).
- **Sombras**: 50 valores → 3–4 niveles (y definir `--shadow-xl`, hoy usado sin existir).
- **Tipografía**: 54 + 19 tamaños → escala única con alturas de línea; definir `--font-size-md` o eliminar sus 2 usos.
- **Z-index**: escala nombrada (base, sticky, drawer, modal, toast, overlay crítico).
- **Alturas de control** (inputs/botones táctiles 40–56 px) y **anchos máximos** de contenedor y modal.
- **Duraciones de transición** (ya existen 2) y keyframes únicos (`spin` ×3, `pulse` ×2, `modalSlideUp` ×2 duplicados).
- **Breakpoints** documentados: móvil, tablet vertical, tablet horizontal/laptop (769–1180), escritorio, escritorio amplio.

## 4. Patrones de interfaz a estandarizar

1. Lista con **búsqueda + filtros + paginación** (Órdenes, Inventario, Menú, Auditoría, Equipo).
2. **Detalle en modal o panel lateral** con acciones agrupadas por riesgo (normal / peligro).
3. **Acciones destructivas** siempre con confirmación y, si mueven dinero o stock, motivo obligatorio (ya existe en Órdenes/POS).
4. **Feedback**: toast para resultado, mensaje en línea para validación; nunca `alert()` nativo.
5. **Estados** de carga, vacío y error en todas las pantallas (hoy faltan los de error).
6. **Formularios** con `<form>` real (Enter envía, `Esc` cancela).
7. **Volver / navegación jerárquica** coherente (breadcrumb o PageHeader con retroceso).
8. **Idioma**: español en toda la interfaz, incluidos los errores de Supabase y la jerga (Void → Anular pago, Refund → Reembolso, Metadata → Detalles).

## 5. Módulos con tratamiento visual particular

| Módulo | Por qué | Necesidad |
|---|---|---|
| POS | Operación rápida, táctil, en tablet | Alta densidad controlada, objetivos táctiles grandes, búsqueda, teclado, sin modales innecesarios |
| Cocina (KDS) | Se lee a distancia | Tipografía grande, colores de SLA, alto contraste, pantalla completa, sonido compatible con iOS |
| Caja | Dinero y arqueo | Cifras grandes, confirmaciones, asistentes por pasos |
| Tickets impresos | Papel de 58/80 mm, monoespaciado | Plantillas aparte del sistema de pantalla |
| Admin de plataforma | Uso interno, mucha información | Puede mantener mayor densidad, pero con los mismos tokens |

## 6. Pantallas que deben compartir estructura

- **Listas administrativas:** Órdenes, Inventario, Menú, Equipo, Auditoría, cola de Impresión, historial de WhatsApp.
- **Configuración:** Negocio, Impresión, WhatsApp, Equipo, Plan → una sección "Configuración" con subnavegación.
- **Reportes:** Analítica + Reportes → una sola sección con periodo seleccionable.
- **Estado de cuenta:** Bloqueada, Suspendida, Plan vencido → una sola plantilla.
- **Acceso:** Login, Registro, Recuperar, Nueva contraseña, Verificar, Onboarding, Aceptar términos.

## 7. Interfaces que necesitan mayor densidad

Admin de negocios, Auditoría, Órdenes (lista), Inventario, Reportes, cuentas abiertas del POS en escritorio, cola de impresión.

## 8. Elementos a conservar por razones funcionales

- IDs y clases de impresión: `#ticket-root`, `#closing-ticket-root` y el bloque `@media print`; contrato ESC/POS de `lib/print/ticket.ts` y del agente (`/api/print-agent/*`).
- Motivos obligatorios y validaciones de cobro, descuento, cancelación, anulación, reembolso y arqueo.
- Asistente de cierre de caja en 3 pasos.
- SLA por colores en cuentas abiertas y cocina.
- Indicadores de tiempo real y de agente de impresión.
- Guardas del layout del dashboard y `SubscriptionGuard`.
- Script de arranque del layout raíz (`no-flexgap`, `--app-h`), `polyfills.ts`, plugin `postcss/legacy-safari.cjs`, `browserslist` y build webpack (soporte iPad mini 2).
- Metadatos PWA y botón de pantalla completa.

## 9. Dependencias que dificultan un rediseño global

Ver `11-DEPENDENCIAS-Y-RIESGOS.md` §5. Resumen: `globals.css` monolítico con duplicados; 260 estilos en línea; 5 mecanismos de estilo; sin componentes base; lógica mezclada con presentación; compatibilidad Safari 12; trabajo concurrente en el POS.

## 10. Decisiones pendientes para el responsable del producto

1. ¿Una sola marca de color (eliminar el morado `#6c5ce7` del admin y del plan vencido)?
2. ¿Adoptar Tailwind (ya instalado) o mantener CSS propio con tokens?
3. ¿Librería de iconos o set propio?
4. ¿Agrupar el menú lateral y mostrar etiquetas en tablet?
5. ¿Unificar Analítica y Reportes?
6. ¿Agregar búsqueda y atajos de teclado al POS como parte del rediseño o como funcionalidad aparte?
7. ¿Habilitar zoom del navegador (accesibilidad) a costa de posibles zooms accidentales en el POS?
