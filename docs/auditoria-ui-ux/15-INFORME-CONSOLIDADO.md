# 15 — Informe consolidado de auditoría UI/UX

> **Para quién:** un diseñador o agente que **no conoce el proyecto** y debe preparar una propuesta de rediseño. Este documento se sostiene solo; los documentos `01`–`14` amplían cada punto.
> **Alcance:** solo inspección. No se modificó código, base de datos, configuración ni despliegues. Commit auditado: `f27d3d1` (rama `main`, 2026-11-29).

---

## 1. Qué es GastroOS

Sistema de punto de venta (SaaS) para restaurantes y negocios de comida, en español, usado sobre todo en **tablets** (incluido un iPad mini 2 con iOS 12, que es un requisito obligatorio) y en computadoras. Funciones: vender (POS con mesas/cuentas, para llevar y a domicilio), cocina (KDS), caja con arqueo, catálogo, recetas, inventario, reportes, auditoría, equipo con roles, impresión de tickets en impresora térmica mediante un agente de Windows, avisos por WhatsApp, planes de suscripción y un panel de administración de la plataforma.

## 2. Arquitectura en una página

- **Next.js 16.1.6 (App Router) + React 19.2.3 + TypeScript**, build con **webpack** y `browserslist` hasta Safari 12; polyfills core-js; plugin PostCSS propio para Safari 12.
- **Supabase self-hosted** (Postgres con RLS, GoTrue, PostgREST, Realtime). **26 de 30 páginas son componentes de cliente que consultan la base directamente** (22 tablas, 27 RPC). Solo impresión, WhatsApp y alta de empleados pasan por la API propia (20 endpoints en `/api`).
- **Sin librería de componentes, sin librería de iconos, sin gestor de estado global.** Contextos: `BusinessContext` (negocio/rol/usuario) y `DialogContext` (confirm/alert).
- **Estilos:** un `globals.css` de 10 406 líneas + `admin.css` de 1 682 + 2 CSS Modules + 2 páginas con styled-jsx + 260 estilos en línea. Tailwind instalado y sin usar.
- **Roles:** OWNER, ADMIN, CASHIER, KITCHEN, INVENTORY + administrador de plataforma; 24 permisos en `src/lib/permissions.ts`.
- **Layouts:** raíz, `(auth)` transparente, dashboard (guardas + Sidebar), admin (header propio) + `AuthHeroLayout`.

## 3. Mapa del sistema

| Área | Rutas |
|---|---|
| Acceso | `/login`, `/register`, `/register/verify`, `/forgot-password`, `/reset-password`, `/auth/callback`, `/onboarding` |
| Legal | `/terms`, `/terms/accept` |
| Estado de cuenta | `/account/blocked`, `/account/suspended`, `/billing/upgrade` |
| Operación | `/dashboard` (Inicio), `/dashboard/pos`, `/dashboard/orders`, `/dashboard/kitchen`, `/dashboard/cash` |
| Catálogo e inventario | `/dashboard/menu`, `/dashboard/menu/recipes` *(huérfana)*, `/dashboard/inventory` |
| Reportes | `/dashboard/analytics`, `/dashboard/reports` *(huérfana)*, `/dashboard/audit` |
| Configuración | `/dashboard/settings/team`, `/whatsapp`, `/printing`, `/business`, `/plan` *(fuera del menú)* |
| Plataforma | `/admin` → `/admin/businesses` |

Menú lateral (13 entradas, filtradas por rol): Inicio · Punto de Venta · Ordenes · Analítica · Cocina · Caja · Menu · Inventario · Equipo · WhatsApp · Impresión · Configuración · Auditoría. En tablet se ve **solo con iconos** (60 px). Detalle y diagrama Mermaid en `03-MAPA-NAVEGACION.md`.

## 4. Estado visual actual (resumen)

- **Identidad reconocible:** índigo `#4f46e5`, fondos claros Slate, tipografía Inter, tarjetas blancas redondeadas, iconos de trazo tipo Lucide.
- **Sin sistema de diseño:** 40 tokens en `:root` muy usados, pero conviven 3 paletas (Slate de tokens, Gray del POS v2, morado `#6c5ce7` del admin y de "plan vencido"), **54 tamaños de fuente**, 21 radios, 50 sombras, 93 paddings, z-index sin escala, 9 implementaciones de modal, ≥12 familias de botón, 12 contenedores de página, 6 estilos de carga y 7 de estado vacío.
- **Calidad desigual:** cobro, venta completada, cierre de caja, impresión y WhatsApp son las pantallas más cuidadas; Cocina, Órdenes, Reportes, Analítica y las pantallas de estado de cuenta, las más improvisadas.

## 5. Registro único de hallazgos

Tipos: **F** = defecto funcional · **V** = inconsistencia visual · **U** = usabilidad · **R** = responsive · **A** = accesibilidad · **S** = seguridad/datos · **N** = navegación. Evidencia: **[E]** comprobado en ejecución, **[C]** código.

| ID | Tipo | Hallazgo | Evid. | Doc |
|---|---|---|---|---|
| H01 | F | Cocina usa `new AudioContext()` sin `webkitAudioContext`: falla en iPad iOS 12 y, sin `error.tsx`, cae la pantalla | C | 05, 11 |
| H02 | R | Registro cortado arriba y abajo, sin scroll, a 1024×768 y 1366×768 (`.login-split` 100vh + `overflow:hidden`) | E | 09 |
| H03 | N | `/terms` exige sesión: el enlace de Términos del registro manda a `/login` | E | 03 |
| H04 | N | `/dashboard/reports` huérfana (sin enlaces entrantes) | C | 03 |
| H05 | N | `/dashboard/menu/recipes` huérfana | C | 03 |
| H06 | F | Enlace "Ver orden en detalle" (`/dashboard/orders?open=ID`) ignorado por Órdenes | C | 03 |
| H07 | N | Auditoría: menú solo OWNER, página OWNER+ADMIN | C | 03 |
| H08 | N | Impresión: menú solo OWNER, edición OWNER+ADMIN | C | 03 |
| H09 | S | 10 páginas sin guarda de rol propia (solo se oculta el enlace) | C | 03, 11 |
| H10 | S | Overrides de permisos por negocio no se aplican al menú | C | 03 |
| H11 | S | `/api/test-inventory` crea datos reales para cualquier usuario autenticado | C | 14 |
| H12 | S | Inventario: stock actualizado con `update` directo + insert separado (no atómico) | C | 11 |
| H13 | U | Órdenes notifica todo con `alert()` nativo (11 usos, "temporal") | C | 05 |
| H14 | U | Caja usa `alert()` nativo (3) y Admin `confirm()` nativo | C | 05, 10 |
| H15 | U | Sin búsqueda en POS, Menú, Inventario ni Órdenes | C | 08 |
| H16 | U | Cada producto del POS abre un modal aunque no se necesiten notas | C | 08 |
| H17 | U/A | Sin atajos de teclado; `Esc` no cierra modales; sin foco atrapado | C | 08, 10 |
| H18 | U | Órdenes: solo 50, sin filtros ni paginación | C | 05 |
| H19 | U | Inicio: KPIs no clicables, sin accesos rápidos, igual para todos los roles | C | 05 |
| H20 | U | Jerga y mensajes en inglés ("Void", "Refund", "Metadata", errores de Supabase) | C/E | 05 |
| H21 | U | Configuración fragmentada en 4 entradas; "Mi plan" solo desde el logo | C | 03 |
| H22 | U | Sidebar solo con iconos en tablet (sin etiquetas) | C | 03 |
| H23 | N | Dos estilos de "volver" (`.back-link`, `.breadcrumb-link`) con destinos fijos | C | 03 |
| H24 | N | Analítica y Reportes duplican el concepto de reportes | C | 03 |
| H25 | N | Sin página 404/500 propia | E/C | 02 |
| H26 | V | 3 paletas (Slate, Gray, morado admin) y 2 morados de marca | C | 07 |
| H27 | V | 54 tamaños de fuente (+19 en admin) | C | 07 |
| H28 | V | 21 radios y 50 sombras distintos | C | 07 |
| H29 | V | 9 implementaciones de modal y 6 botones de cierre | C | 06, 10 |
| H30 | V | ≥12 familias de botón; 10 usos de `btn-primary/secondary` sin `.btn` | C | 06 |
| H31 | V | 12 contenedores de página y 6 encabezados distintos | C | 05 |
| H32 | V | 6 estilos de carga y 7 de vacío; solo Inicio tiene skeleton | C | 05 |
| H33 | V | Bloques CSS duplicados (`.inventory-*` ×4, modales ×3, `.form-input` ×3) | C | 07 |
| H34 | V | 8 variables CSS usadas sin definir | C | 07 |
| H35 | V | 5 mecanismos de estilo + 260 estilos en línea + 213 hex en TSX | C | 07 |
| H36 | V | Iconografía mixta: 155 SVG en línea, 11 `Icon*`, emojis, iconos de texto (`$ # *`) | C | 07 |
| H37 | V | Admin y "plan vencido" con sistema visual propio | C | 07 |
| H38 | V | Clases semánticamente erróneas (Órdenes usa `.product-*`; Config/Impresión/WhatsApp usan `.team-page`) | C | 05 |
| H39 | V | Foto del login con la marca de otro restaurante y un POS ajeno | E | 05 |
| H40 | V | Flujo de registro mezcla split y tarjeta centrada (verify, onboarding) | E/C | 05 |
| H41 | R | Tramo 769–1180 px sin diseño propio fuera del POS | C | 09 |
| H42 | R | Tablas sin versión móvil (Analítica, Equipo) | C | 09 |
| H43 | R | Cocina con `height:100vh` en línea dentro del layout con padding | C | 09 |
| H44 | R | Caja sin reglas entre 481 y 768 px | C | 09 |
| H45 | R | `gap` en estilos en línea sin respaldo para Safari 12 | C | 09 |
| H46 | R | POS móvil con dos barras de navegación (header + pestañas) | C | 03 |
| H47 | A | Zoom bloqueado (`userScalable:false`, `maximumScale:1`) | C | 08 |
| H48 | A | Texto secundario `#94a3b8` sobre blanco ≈ 2.6:1 (no cumple AA) | C | 08 |
| H49 | A | Solo 30 atributos `aria-*`/`role`; iconos y `×` sin etiqueta | C | 08 |
| H50 | U | Gastos (`expenses`) se reportan pero no hay pantalla para capturarlos | C | 04 |
| H51 | U | Categorías: sin edición ni reordenamiento en la interfaz | C | 04 |
| H52 | V | Recursos de plantilla sin uso en `public/` (5 SVG) | C | 02 |
| H53 | U | Términos y Aceptar términos con estilos en línea, sin tipografía de lectura | C | 05 |
| H54 | U | Pantallas de cuenta bloqueada/suspendida sin vía de contacto | C | 05 |

**Totales por tipo (calculados sobre la tabla; se cuenta el primer tipo de cada fila):** F 2 · S 4 · N 8 · U 14 · V 16 · R 7 · A 3 → **54 hallazgos**. **Inconsistencias: 20** = los 16 de tipo V + 4 de navegación/rol (H07, H08, H23, H24).

## 6. Prioridades recomendadas para el rediseño

1. **Crítico:** POS (búsqueda, agregar sin modal, teclado), Cocina (compatibilidad iOS 12 y layout), Registro (scroll en pantallas bajas).
2. **Alto:** componentes base (botón, modal/hoja, campo, toast) y reemplazo de `alert()`/`confirm()`; shell de navegación (agrupación, etiquetas en tablet, Reportes/Recetas/Plan visibles); Órdenes (filtros, búsqueda, detalle por URL); Caja, Inventario, Menú e Inicio.
3. **Medio:** unificar paletas y escalas (tokens), tablas responsivas, pantallas de configuración con estructura común, pantallas de estado de cuenta en una plantilla, admin con tokens compartidos.
4. **Bajo:** acceso (login/recuperar), carga, recursos sin uso.

Matriz completa con notas 1–10 en `12-MATRIZ-DIAGNOSTICO.md`.

## 7. Qué no tocar sin cuidado

Lógica de cobro, folios, pagos, cancelaciones/anulaciones/reembolsos, arqueo de caja, stock, plantillas y contrato de impresión, permisos/menú, guardas del layout y todo el soporte de Safari 12 (webpack, `browserslist`, polyfills, plugin `legacy-safari.cjs`, script de arranque). Detalle en `11-DEPENDENCIAS-Y-RIESGOS.md` y `13-PREPARACION-REDISENO.md` §8.

## 8. Verificación de cobertura (segunda inspección)

Contraste automático del sistema de archivos del commit `f27d3d1` contra los inventarios:
- 30/30 `page.tsx` presentes en `inventario-rutas.json`.
- 19/19 `route.ts` presentes en el inventario de API.
- 12/12 archivos `.tsx` que no son página, layout ni loading tienen fila en `inventario-componentes.json`.
- 18 destinos de navegación interna distintos (`href`, `push`, `replace`, `redirect`, `location.href`): todos apuntan a páginas existentes (el problema de `/terms` es de acceso, no de existencia).
- `NAV_ITEMS` (13) revisado manualmente contra las rutas.

## 9. Resumen cuantitativo

| Métrica | Valor | Nota |
|---|---|---|
| Rutas de interfaz | **31** | 30 `page.tsx` + `/auth/callback` (route handler que redirige) |
| Recursos de metadatos/estáticos | 6 | manifest, icon, apple-icon, ZIP del agente, imagen hero, 5 SVG sin uso (agrupados) |
| Endpoints de API | **21** | 20 en `/api` (18 archivos) + `GET /auth/callback` |
| Páginas únicas | **30** | 28 con interfaz + 2 redirecciones puras (`/`, `/admin`) |
| Módulos | **19** | M1–M19 en `04-INVENTARIO-MODULOS.md` |
| Layouts | **5** | 4 `layout.tsx` (raíz, auth, dashboard, admin) + `AuthHeroLayout`; además 4 pantallas autónomas sin layout común |
| Componentes React | **18** | Entradas del inventario (incluye componentes internos de páginas e iconos agrupados) |
| Patrones CSS que actúan como componentes | 13 | Botón, modal, campo, tarjeta, KPI, badge, tabla, encabezado, vacío, carga, toast, toggle, segmentado (+ utilidades) |
| Modales, drawers y diálogos | **30** + 1 guía en línea + 3 puntos con diálogos nativos (15 invocaciones) | `10-INTERFACES-SIN-RUTA.md` |
| Formularios | **30** funcionales (solo 4 con `<form>` real) | Lista en §10 |
| Roles | **5** de negocio + 1 de plataforma | |
| Permisos | 24 | `permissions.ts` |
| Pantallas verificadas visualmente | **4** (28 capturas: 4 pantallas × 7 anchos) | + comportamiento HTTP verificado en 26 rutas |
| Pantallas pendientes de verificar visualmente | **24** con interfaz (26 páginas menos 2 redirecciones) | Requieren sesión; ver `capturas/README.md` |
| Hallazgos totales | **54** | §5 |
| Inconsistencias (visuales + de navegación/rol) | **20** | 16 visuales (H26–H40, H52) + 4 de navegación/rol (H07, H08, H23, H24) |

**Diferencia entre rutas detectadas y páginas inspeccionadas:** las 31 rutas de interfaz se inspeccionaron todas en el código. Solo 4 se inspeccionaron también visualmente; las otras 26 páginas (24 con interfaz y 2 redirecciones) no pudieron renderizarse con datos por requerir sesión, así que su evaluación visual y responsive es **deducida del código**. **La cobertura de código es completa; la cobertura visual es parcial (4 de 28 pantallas con interfaz, ≈14 %).** No se declara cobertura del 100 %.

## 10. Lista de formularios funcionales

1 Login · 2 Registro · 3 Recuperar contraseña · 4 Nueva contraseña · 5 Onboarding · 6 Aceptar términos · 7 Datos de la orden en POS (cliente, WhatsApp, entrega, paga con) · 8 Personalizar producto · 9 Cobro · 10 Cancelar orden (POS) · 11 Cancelar orden (Órdenes) · 12 Anular pago · 13 Reembolso · 14 Abrir caja · 15 Movimiento de caja · 16 Cierre de caja · 17 Producto · 18 Categoría · 19 Ingrediente · 20 Nuevo ítem de inventario · 21 Movimiento de inventario · 22 Agregar empleado · 23 Cambiar rol · 24 Configuración del negocio (toggles) · 25 Diseño del ticket · 26 Mensaje de prueba WhatsApp · 27 Plantillas WhatsApp · 28 Filtros de auditoría · 29 Búsqueda/filtros del admin · 30 Acciones del admin (extender trial, asignar/programar plan).

## 11. Limitaciones de esta auditoría

- Sin sesión ni datos: 24 pantallas con interfaz no se vieron renderizadas; sus problemas visuales y responsive se deducen del código.
- No se probó en un iPad físico; la compatibilidad con iOS 12 se evaluó por código (APIs y CSS).
- Edge headless no emula dispositivos táctiles ni `hover:none`; para 390/360 px se usó un `iframe`.
- La extracción automática se verificó a mano en los puntos dudosos (se corrigieron tres falsos resultados durante la auditoría: variables BEM confundidas con variables CSS, notificaciones de Órdenes que parecían toasts y el uso de la RPC de inventario).
- Otra sesión de desarrollo seguía trabajando en el repositorio; la auditoría se fijó al commit `f27d3d1` en un worktree aislado.
