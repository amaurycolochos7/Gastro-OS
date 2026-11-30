# 05 — Auditoría individual de pantallas

> Commit `f27d3d1`. **Método:** lectura del JSX y del CSS de cada página (esqueleto de clases, encabezados, campos, botones, modales y condiciones), más verificación visual en ejecución de las 4 pantallas públicas. Las pantallas que requieren sesión **no** se verificaron visualmente: sus descripciones vienen del código y se marcan **[código]**. Las verificadas se marcan **[visual]**. Las cifras (inputs, botones, estilos en línea) provienen de `inventario-rutas.json`.

Formato por pantalla: Propósito · Distribución · Encabezado · Acciones · Formularios y campos · Tablas/tarjetas/filtros/búsqueda/paginación/gráficas · Modales · Estados (indicadores, confirmación, error, carga, vacío) · Condicionales por rol/estado · Móvil · Problemas visuales · Problemas de usabilidad · Inconsistencias.

---

## P01 · `/login` — Iniciar sesión **[visual]**
- **Propósito:** entrar con correo/contraseña o Google.
- **Distribución:** `AuthHeroLayout` dividido 50/50: foto con degradado morado, título "Gestiona tu restaurante con inteligencia", subtítulo y 4 viñetas con check; a la derecha marca "GastroOS / Sistema de punto de venta", tarjeta blanca y pie "Conexión segura SSL · © 2026".
- **Encabezado:** "Iniciar sesión" (h2 dentro de la tarjeta; no hay h1 visible en el formulario, el h1 es "GastroOS").
- **Acciones:** Continuar con Google (secundario con borde), Ingresar (primario lleno), "¿Olvidaste tu contraseña?" (enlace), "Crear cuenta gratis" (botón gris claro subrayado).
- **Campos:** correo (icono, `autoFocus`), contraseña (icono + botón mostrar/ocultar con `tabIndex=-1`). Formulario real (`<form onSubmit>`).
- **Estados:** error en `.form-error-box` con el mensaje crudo de Supabase (en inglés: "Invalid login credentials"); carga "Ingresando..." con spinner en el botón; no hay estado vacío.
- **Móvil:** ≤768 px oculta el hero, tarjeta a todo lo ancho, sin scroll en pantallas bajas (`max-height:700px` reduce espacios). [visual 390/360]
- **Problemas visuales:** la foto de stock muestra el letrero de otro restaurante ("THE OAK & VINE") y un POS que no es GastroOS; el botón "Crear cuenta gratis" usa subrayado sobre fondo gris (parece enlace y botón a la vez).
- **Usabilidad:** mensajes de error de Supabase sin traducir; el foco automático en correo es correcto.
- **Inconsistencias:** botón de Google con estilos propios (`.btn-google`) distinto de `.btn-secondary`.

## P02 · `/register` — Registro **[visual]**
- **Propósito:** crear cuenta. **Distribución:** igual que login (AuthHeroLayout).
- **Campos (4):** correo, contraseña, confirmar contraseña (con mostrar/ocultar), checkbox de términos; lista de requisitos de contraseña en vivo (`.password-requirements`).
- **Acciones:** Google, Crear cuenta, enlace a Términos (`target=_blank`), "Inicia sesión".
- **Estados:** error inline; carga en botón; al terminar `router.push('/register/verify')`.
- **Problemas:** el enlace **Términos abre /terms, que redirige a /login** para quien no tiene sesión (enlace roto verificado). 6 estilos en línea y 2 colores hex en el TSX.

## P03 · `/register/verify` — Verifica tu correo **[visual]**
- Componente de servidor; tarjeta centrada `.auth-page` con 5 estilos en línea; icono, texto y botón "Ir a iniciar sesión". No usa AuthHeroLayout → **inconsistente** con el resto del flujo de registro (cambia de split a tarjeta centrada).

## P04 · `/forgot-password` — Recuperar contraseña **[visual]**
- AuthHeroLayout; 1 campo (correo) + "Enviar enlace"; estado de éxito "Revisa tu correo" sustituye la tarjeta; enlace "Volver a iniciar sesión". Sin problemas graves; mismos mensajes de error crudos.

## P05 · `/reset-password` — Nueva contraseña **[código]**
- AuthHeroLayout; 2 campos con requisitos y mostrar/ocultar; estado de éxito "¡Contraseña actualizada!" y salto a /dashboard. Solo accesible con sesión de recuperación (no es ruta pública; correcto por diseño, pero un enlace caducado manda a /login sin explicación).

## P06 · `/onboarding` — Alta del negocio **[código]**
- **Asistente de 3 pasos en una tarjeta centrada** (`.auth-page/.auth-card`): (1) "¿Cómo vendes?" — 2 opciones grandes (restaurante con mesas / mostrador), (2) nombre del negocio (placeholder según el modo), (3) "¿Qué tipo de comida?" — opciones de tipo.
- 7 botones, 1 input, 9 estilos en línea. Sin indicador de progreso consistente con el asistente de caja (`cw-steps`). Bloqueo → /account/blocked.
- **Problema:** layout visual distinto del de login/registro (que es split).

## P07 · `/terms` — Términos y condiciones **[código + verificación de redirección]**
- Documento de 10 secciones con estilos en línea (6) y 5 colores hex; enlace a "/". **Inaccesible sin sesión** (verificado). Sin tipografía de lectura (ancho de línea, interlineado) definida en el sistema.

## P08 · `/terms/accept` — Aceptar términos **[código]**
- Tarjeta con h1 con estilos en línea, enlace a /terms, checkbox y botón aceptar/cerrar sesión. 8 estilos en línea, 10 hex. No reutiliza `.auth-card`.

## P09 · `/account/blocked` — Cuenta eliminada **[código]**
- Pantalla completa construida con un **objeto `styles` en JS** (14 hex). Icono, título, texto y "Cerrar sesión". Sin enlace de soporte/contacto.

## P10 · `/account/suspended` — Cuenta suspendida **[código]**
- `<style jsx>` con 20 hex; fondo con **"dashboard falso" difuminado** (`.fake-header`, `.fake-card`) y tarjeta central; sondea la reactivación y redirige a /dashboard. Único botón: "Cerrar sesión". Sin contacto.

## P11 · `/billing/upgrade` — Plan vencido **[código]**
- `<style jsx>` con 46 hex y acento `#6c5ce7` (paleta del admin, no la de la app `#4f46e5`). Encabezado con icono/título/negocio/subtítulo y aviso "tus datos están seguros"; rejilla de tarjetas de plan con precio, intervalo y características; badge en el plan premium; pie con "Cerrar sesión". Sondea reactivación. **Inconsistencia de marca** (otro morado).

## P12 · `/admin/businesses` — Negocios (admin) **[código]**
- **Layout:** header superior oscuro/morado propio (`admin.css`, 1 682 líneas, paleta `#6c5ce7`, `#1a1a2e`).
- **Barra de herramientas:** búsqueda ("Buscar por nombre, email o ID..." con botón limpiar), 4 selectores de filtro (estado, plan, tipo, vencimiento), orden (campo + dirección), "Limpiar filtros", exportar CSV.
- **Contenido:** tarjetas de negocio (`.admin-biz-card`) con iconos locales (11 componentes `Icon*`).
- **Drawer lateral** con 5 pestañas: Suscripción (plan, estado, precio, periodos, notas, historial), Límites (productos, ventas/día, usuarios, almacenamiento, caja), Actividad, Operación (modo, tipo, fechas, owner, IDs), Acciones (extender trial, asignar plan, programar cambio, acciones peligrosas: suspender, eliminar/restaurar).
- **Modales:** confirmación de acción (`admin-modal`, variante `--wide`), eliminar (con confirmación reforzada), restaurar. Toast propio (`admin-toast`).
- **Estados:** 8 indicadores de carga, 6 estados vacíos.
- **Problemas:** 28 estilos en línea y 43 hex en el TSX; usa `window.confirm` en el botón de salir (`AdminLogoutButton`); sistema visual totalmente separado del resto de la app. 1 757 líneas en un solo archivo.

## P13 · `/dashboard` — Inicio **[código]**
- **Propósito:** resumen del día. **Distribución:** banner de plan (solo OWNER, enlace a Mi plan, con días restantes y estado), encabezado con el **nombre del negocio** (h1) y la fecha larga en español como subtítulo, rejilla de **4 tarjetas KPI** (Ventas hoy, Ventas del turno, Ticket promedio, Caja abierta/cerrada) con icono, etiqueta, valor y subtítulo.
- **Carga:** título "Bienvenido a GastroOS" + 4 tarjetas *skeleton* (único lugar con skeletons). **Sin estado de error.**
- **Problemas de usabilidad:** las tarjetas no son clicables (no llevan a Caja, Órdenes ni Reportes); no hay accesos rápidos a las tareas diarias (Vender, Abrir caja); un usuario KITCHEN o INVENTORY ve ventas del día (información no pertinente a su rol).

## P14 · `/dashboard/pos` — Punto de venta **[código; maquetas visuales con CSS real en sesiones previas]**
- **Distribución:** rejilla de 3 columnas (`.pos-layout-v2`): catálogo · orden · cuentas abiertas. Escritorio `1.5fr 420px 340px`; tablet 769–1180 px `1fr 400px 280px`; ≤768 px una columna con **pestañas inferiores fijas** (Catálogo / Orden / Cuentas) con badges.
- **Catálogo:** tarjetas de categoría (inicial en cuadro + nombre + conteo; lista compacta en tablet) → tarjetas de producto (nombre + precio) con botón ‹ para volver. **Sin buscador de productos** ni lector de código de barras; sin favoritos.
- **Panel de orden:** encabezado en 3 filas (estado "Nueva orden/Editando" + Salir/Limpiar; campos cliente/mesa y WhatsApp; control segmentado Aquí/Llevar/Domicilio); bloque "Entrega y cobro" al elegir Llevar/Domicilio (dirección, referencia, "Paga con $" y cambio calculado); lista de partidas con −/+ y notas; pie con total y 2 botones (Guardar cuenta/Enviar a cocina · Cobrar directo/Cobrar).
- **Cuentas abiertas:** tarjetas con franja de estado y SLA (verde/ámbar/rojo/azul), tiempo, folio/mesa, datos de entrega, 3 partidas + "más…", total y barra de acciones en 2 filas (Finalizar/Ya salió/Cobrar · Retomar, imprimir, ✕). Indicador de tiempo real (punto verde/ámbar/rojo).
- **Modales:** personalizar producto (cantidad, notas), cobro de 2 columnas (servicio, método, descuento, efectivo con botones rápidos, cambio, confirmar), venta completada (cambio a entregar, resumen, Imprimir/Nueva venta, enlace a la orden), límite alcanzado (emoji 🚫), cancelar orden (motivo obligatorio). Toast inferior.
- **Estados:** "Cargando..." textual (`.p-lg`), "Sin turno abierto" con botón a Caja, vacíos de catálogo/orden/cuentas.
- **Condicionales:** textos y botones cambian con `kitchenEnabled` (Mesa vs Cliente, Enviar a cocina vs Guardar cuenta), con `editingOrderId`, con `payingOpenOrderId`, con `printAgentConfigured`/`autoPrint`, con el tipo de servicio.
- **Problemas:** archivo de **1 665 líneas** con 49 `useState`; 23 estilos en línea y 12 hex; 3 sistemas de botón distintos dentro de la misma pantalla (`.btn`, `.pos-action-btn`, `.pay-*`); el modal de personalizar usa el modal genérico mientras cobro y confirmación usan modales propios. Sin atajos de teclado (no hay `onKeyDown` salvo Enter en el teléfono).

## P15 · `/dashboard/orders` — Órdenes **[código]**
- Encabezado "Órdenes"; lista de las **últimas 50** órdenes reutilizando clases del catálogo (`.product-list`, `.product-info`, `.product-name`, `.product-price`).
- **Sin búsqueda, filtros por fecha/estado, ni paginación.**
- **Modales:** detalle (folio, meta, partidas, pagos, total, botones Cancelar/Void/Refund/Reimprimir según permiso), cancelar, void y refund (los 3 con motivo obligatorio en textarea). Títulos en inglés ("Void (Anular pago)", "Refund (Reembolso)").
- **Estados:** "Cargando órdenes...", vacío "No hay órdenes"; **las 11 notificaciones usan `alert()` nativo** (`showToast` en `orders/page.tsx:172` llama a `alert(message)` con el comentario "Temporal - reemplazar con tu sistema de toasts"). 26 estilos en línea.
- **Problemas:** el deep link `?open=ID` del POS no abre el detalle; jerga técnica en inglés; botones de acción en un solo bloque sin jerarquía de peligro.

## P16 · `/dashboard/analytics` — Analítica **[código]**
- Encabezado con mes (capitalizado en línea) y botón recargar; 3 tarjetas resumen con **iconos de texto** (`$`, `#`, `*`); tabla "Ventas por producto" con medallas top 3, cantidad y monto. Spinner al cargar; vacío con `--` como icono.
- **Problemas:** solo mes en curso, sin selector de periodo ni exportación; iconos improvisados.

## P17 · `/dashboard/kitchen` — Cocina (KDS) **[código]**
- Contenedor a `100vh` con **21 estilos en línea** y 22 hex; header blanco con "Cocina" (h2 en línea), punto de estado y botón para activar sonido; rejilla de comandas (`.kds-order-*`) con partidas y botón de cambio de estado.
- **Carga:** `<div className="p-lg">Cargando...</div>`. Sin estado de error.
- **Defecto crítico:** `new AudioContext()` sin `webkitAudioContext` → en iPad iOS 12 lanza excepción dentro de `useEffect` y, sin `error.tsx`, la pantalla falla.
- **Problemas:** `height:100vh` dentro del layout con padding (desborda); `gap` en línea sin respaldo para Safari 12; jerarquía tipográfica ad hoc.

## P18 · `/dashboard/cash` — Caja **[código]**
- **Sin turno:** tarjeta centrada "Iniciar turno" con icono, input grande de monto con `$`, botón y nota.
- **Con turno:** encabezado con badge "Turno abierto" y hora + botón Cerrar caja; tarjeta de balance grande; 3 KPI (Apertura, Entradas, Salidas); formulario de movimiento (monto, razón, botones Entrada/Salida); historial de movimientos (icono, razón, hora, monto, chevron) → modal de detalle.
- **Asistente de cierre (`cw-*`)** con indicador de 3 pasos: Resumen (advertencias con severidad, resumen de cobros, efectivo esperado) → Arqueo (efectivo contado, tarjeta de diferencia exacta/dentro/fuera de tolerancia, totales) → Cierre (fondo para siguiente turno, retiro, notas obligatorias si hay diferencia). Modal de éxito "¡Corte Correcto!" con imprimir.
- **Estados:** "Cargando caja...", vacío de movimientos; **errores con `alert()` nativo (3: cargar resumen, notas requeridas, cerrar caja)**, a diferencia del `DialogContext` de otras pantallas.
- **Móvil:** solo hay reglas `≤480 px` para `cash`/`cw`; entre 481 y 768 px usa el diseño de escritorio.

## P19 · `/dashboard/menu` — Menú **[código]**
- Header propio (`.menu-header`: título, subtítulo con conteo, botones "+ Categoría" y "+ Producto"); chips de filtro por categoría (Todos, cada categoría, "Sin categoría"); lista `menu-grid` de filas (avatar inicial, nombre, categoría, badge de inventario, precio, editar/eliminar, badge "Inactivo").
- **Modales propios** `.menu-modal` (no el genérico): producto (nombre, precio con `$`, categoría con creación en línea, inventario vinculado con ayuda) y categoría (nombre). Modal de límite genérico.
- **Estados:** spinner propio (`.menu-loading-spinner`), vacío con icono y botón; confirmaciones con `DialogContext` (2) y `alert` del contexto (1).
- **Problemas:** **sin buscador**; sin edición/reordenamiento de categorías; no enlaza a Recetas (que existe).

## P20 · `/dashboard/menu/recipes` — Recetas **[código]**
- Breadcrumb "← Menú", h1 "Recetas"; dos columnas: lista de productos (botones con nombre y precio) y detalle (nombre, botón agregar, filas de ingrediente con input de cantidad, unidad y borrar). Modal "Agregar Ingrediente" sin `modal-body` (estructura distinta del resto).
- **Huérfana**; vacío "No hay productos con receta" con botón a Menú.

## P21 · `/dashboard/inventory` — Inventario **[código]**
- `.page-header` con "Inventario" y botón nuevo; tarjetas `.inventory-card` (nombre, badge "auto", categoría, estado de stock, valor+unidad, 4 acciones: entrada, salida, ajuste, eliminar).
- Modales `NewItemModal` (nombre, categoría con "Otro..." libre, unidad, stock inicial, mínimo, toggle de descuento automático) y `MovementModal` (stock actual, cantidad, razón, vista previa del resultado, error en `.alert-danger`).
- **Sin búsqueda ni filtros**, sin alerta visual global de "bajo stock". `.inventory-*` está definido **4 veces** en `globals.css` (reglas que se pisan).
- **Lógica sensible:** el stock se actualiza con `update` directo desde el cliente y el movimiento se inserta aparte (no atómico).

## P22 · `/dashboard/reports` — Reportes **[código]**
- Breadcrumb a Inicio; "Últimos 7 días"; 4 tarjetas (Ingresos, Gastos, Utilidad neta con fondo verde/rojo en línea, Ticket promedio); "Ventas por día" con barras hechas con `div`; "Gastos por categoría"; "Top 10" a ancho completo. 11 estilos en línea, 9 hex.
- **Huérfana**; periodo fijo; "Gastos" no tiene fuente de captura.

## P23 · `/dashboard/audit` — Auditoría **[código]**
- `.page-header` con back-link; 3 selectores (acción, entidad, periodo); **tabla en escritorio** (Fecha, Usuario, Acción, Entidad) con filas clicables y **lista de tarjetas en móvil** (`desktop-only`/`mobile-only`); paginación (info + anterior/siguiente); modal de detalle con metadatos JSON (`<pre>`) y botón copiar.
- **Única pantalla con tabla responsiva de verdad y paginación.** Sin búsqueda por texto.

## P24 · `/dashboard/settings/team` — Mi equipo **[código]**
- `.team-page`; back-link; botón "Agregar empleado"; tabla Persona (avatar, nombre, correo) / Rol (badge por rol) / Estado / Acciones.
- Modales: agregar empleado (nombre, correo o teléfono, contraseña, rol con descripción), cambiar rol (cierre con `btn btn-icon ✕`, distinto del resto), límite.
- **Móvil:** la tabla no tiene variante móvil (≤768 solo ajusta `member`/`role` parcialmente) → desbordamiento horizontal probable [código].

## P25 · `/dashboard/settings/whatsapp` — WhatsApp **[código]**
- `.team-page` + CSS Module propio. Tarjeta de estado (no configurado / sin respuesta / conectado con prueba y desvincular / vinculación con `WaPair`), tarjeta de avisos con `Switch` por tipo, editor de plantilla con chips de variables y burbuja de vista previa, tabla de historial con reintento.
- Buen nivel de detalle, pero con estética propia (pills, burbuja) que no existe en el resto.

## P26 · `/dashboard/settings/printing` — Impresión **[código]**
- `.team-page` + CSS Module. Estado del agente (punto, titular, datos), probar/desconectar; pasos de instalación con descarga y generación de clave (caja con la clave y copiar); formulario de diseño del ticket + **papel simulado** con vista previa; tabla "Últimos tickets" con pills de estado y acciones.
- 8 estilos en línea; confirmaciones vía `DialogContext`.

## P27 · `/dashboard/settings/business` — Configuración **[código]**
- Reutiliza `.team-page` (nombre semántico incorrecto). Dos tarjetas: toggle "Cocina" y "Permisos del equipo" con 3 toggles. Sin guardar explícito (cambia al tocar) y avisos con `alert` del contexto.

## P28 · `/dashboard/settings/plan` — Mi plan **[código]**
- Tarjeta de plan (nombre, código, badge de estado, precio, intervalo), fechas (fin de prueba, renovación, días restantes con `urgent`), avisos; tarjeta "Uso del plan" con 3 barras (Productos, Ventas hoy, Usuarios). Sin botón para cambiar o pagar plan (solo "contacta soporte").

## P29 · `/` y `/admin` — Redirecciones
- Sin interfaz (P29a `/` verificado: 307 → /login; P29b `/admin` → /admin/businesses).

## P30 · Pantalla de carga del dashboard (`loading.tsx`)
- Spinner centrado (`.dashboard-loading`) mostrado al navegar entre módulos.

---

## Resumen de inconsistencias entre pantallas

| Aspecto | Variantes encontradas |
|---|---|
| Contenedor de página | `.page-container`, `.team-page`, `.menu-page`, `.cash-page`, `.reports-page`, `.recipes-page`, `.analytics-page`, `.audit-page`, `.plan-page`, `.dashboard-page`, `.kds-layout`, `.pos-layout-v2` (12) |
| Título de página | `h1.page-title`, `h1` suelto en `.page-header`, `h1.menu-title`, `h1.dashboard-title`, `h2` en línea (Cocina), sin título (POS, Caja con turno) |
| Volver | `.back-link` (con icono o "← Volver"), `.breadcrumb-link`, ninguno |
| Carga | skeleton (Inicio), spinner propio (Menú, Analítica), texto "Cargando…" en `p`, `div.p-lg`, tarjeta, `page-loading` |
| Vacío | `.empty-state`, `.menu-empty`, `.analytics-empty` ("--"), `.audit-empty`, `.pos-sidebar-empty`, `.cash-movements-empty`, texto suelto |
| Errores | `alert()` nativo (Caja ×3, Órdenes ×11 vía `showToast`), `DialogContext.alert` (Menú, Equipo, Impresión, WhatsApp, Config), toast (POS, Admin), `.form-error-box` (auth), `.alert-danger` (Inventario, Equipo), texto en CSS Module (`s.error`) |
| Confirmaciones | `DialogContext.confirm` (8), modal con motivo (Órdenes, POS), `window.confirm` (admin), sin confirmación (toggles de configuración) |
| Cierre de modal | `×` en `.btn-close`, `&times;` en `.modal-close`, `✕` en `.btn btn-icon`, `.menu-modal-close` con SVG, `.cw-close`, `.pay-close` |
| Idioma | Mezcla español/inglés ("Void", "Refund", "Metadata", "auto", errores de Supabase); acentos omitidos en el menú ("Ordenes", "Menu", "Cerrar sesion") |
