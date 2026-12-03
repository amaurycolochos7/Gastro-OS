# GASTROOS — REDISEÑO INTEGRAL APPLE DESIGN SYSTEM

## 1. Misión principal

Actúa como un equipo multidisciplinario compuesto por:

- Principal Product Designer.
- Senior UX/UI Designer especializado en Apple Human Interface Guidelines.
- Arquitecto frontend.
- Ingeniero de software sénior.
- Especialista en sistemas POS y administración de restaurantes.
- Especialista en accesibilidad y diseño responsive.
- Ingeniero de calidad y pruebas automatizadas.

Tu misión es ejecutar el rediseño integral de GastroOS, transformándolo en un producto comercial premium, profesional, moderno, rápido, consistente y altamente funcional, inspirado en los principios de diseño de Apple.

No quiero únicamente una propuesta, documentación, maqueta o cambio superficial de estilos.

**Quiero que implementes el rediseño completo en el sistema real, cubriendo todas sus páginas, rutas, módulos, componentes, formularios, diálogos y estados visuales.**

Trabaja de manera autónoma, organizada y progresiva. No te detengas después de rediseñar el dashboard, el login o el menú lateral.

El resultado debe ser un sistema visual completo y centralizado, preparado para crecer y mantenerse durante los próximos años.

---

# 2. Localización y aplicación obligatoria de la skill Apple Design

Antes de modificar cualquier archivo, investiga las skills de diseño disponibles en el entorno de desarrollo.

En otros proyectos desarrollados por nosotros, particularmente BarberSistem, BarberSystem, Forbice o el sistema de barberías, existe una skill relacionada con Apple Design que deberá utilizarse como referencia principal.

Busca en los proyectos disponibles, configuraciones del agente, instrucciones globales y directorios de skills, incluyendo, cuando existan:

- `.agents/skills/`
- `.claude/skills/`
- `.codex/skills/`
- `.cursor/rules/`
- Directorios globales de skills.
- Archivos `SKILL.md`.
- Archivos `AGENTS.md`.
- Archivos de instrucciones de diseño.
- Documentación de proyectos anteriores.

Busca términos como:

- Apple Design.
- Apple UI.
- Apple Human Interface Guidelines.
- Apple Design System.
- Cupertino.
- iOS Design.
- macOS Design.
- Premium UI.
- Forbice.
- BarberSistem.

Cuando localices la skill:

1. Lee su contenido completo.
2. Revisa todos sus documentos y referencias asociadas.
3. Identifica sus reglas obligatorias.
4. Identifica patrones visuales utilizados en proyectos anteriores.
5. Inspecciona los componentes y estilos implementados en el sistema de barberías.
6. Determina cuáles de esos principios pueden reutilizarse en GastroOS.
7. Adapta esos principios a un entorno comercial y de punto de venta.
8. Documenta la ubicación exacta de la skill y las reglas adoptadas.
9. Utiliza la skill durante todo el proceso de desarrollo, no únicamente durante la planificación.

El proyecto BarberSistem es una referencia de diseño, no una autorización para modificarlo.

No copies su lógica de negocio, credenciales, configuraciones, datos, integraciones ni recursos que no correspondan a GastroOS.

Si no encuentras la skill, documenta dónde buscaste y continúa aplicando las reglas de diseño establecidas en este prompt. No inventes haber localizado una skill.

---

# 3. Documentación de referencia obligatoria

Antes de implementar cambios, lee completamente la auditoría existente dentro de `docs/auditoria-ui-ux/`, o su ubicación real en el proyecto.

Debes considerar todos los documentos:

- `00-RESUMEN-EJECUTIVO.md`
- `01-ARQUITECTURA-ACTUAL.md`
- `02-INVENTARIO-COMPLETO-RUTAS.md`
- `03-MAPA-NAVEGACION.md`
- `04-INVENTARIO-MODULOS.md`
- `05-AUDITORIA-PANTALLAS.md`
- `06-INVENTARIO-COMPONENTES.md`
- `07-SISTEMA-VISUAL-ACTUAL.md`
- `08-AUDITORIA-UX.md`
- `09-AUDITORIA-RESPONSIVE.md`
- `10-INTERFACES-SIN-RUTA.md`
- `11-DEPENDENCIAS-Y-RIESGOS.md`
- `12-MATRIZ-DIAGNOSTICO.md`
- `13-PREPARACION-REDISENO.md`
- `14-INVENTARIO-API.md`
- `15-INFORME-CONSOLIDADO.md`
- `inventario-rutas.json`
- `inventario-componentes.json`
- Directorio de capturas.

La auditoría se realizó sobre el commit `f27d3d1`. Antes de implementar, contrasta el inventario con el estado actual del repositorio, porque podrían existir cambios posteriores.

La línea base de la auditoría contiene:

- 31 rutas de interfaz y redirección.
- 30 páginas, de las cuales 28 tienen interfaz.
- 19 módulos.
- 21 endpoints de API.
- 18 componentes React inventariados.
- 13 patrones CSS compartidos.
- 30 modales, drawers y diálogos.
- 30 formularios funcionales.
- 5 roles de negocio y 1 rol de plataforma.
- 24 permisos.
- 54 hallazgos.
- 20 inconsistencias.
- 24 pantallas pendientes de verificación visual autenticada.

Ninguna página existente debe quedar fuera del rediseño.

---

# 4. Protección del proyecto y preparación inicial

Antes de comenzar:

1. Inspecciona `git status`.
2. Identifica cambios sin confirmar.
3. Detecta si existen otros agentes trabajando sobre el proyecto.
4. No sobrescribas cambios ajenos.
5. Identifica la rama actual y el mecanismo de despliegue.
6. Crea una rama de trabajo aislada para el rediseño.
7. Conserva un punto de referencia del código actual.
8. Ejecuta las verificaciones iniciales de compilación, TypeScript y pruebas disponibles.
9. Registra los errores preexistentes.
10. Identifica dependencias críticas del frontend.
11. Establece una estrategia de reversión por fases.
12. Prepara un entorno local de pruebas con datos ficticios.

La auditoría indica que existe despliegue automático desde `main` mediante Dokploy.

Por lo tanto, no debes hacer push ni merge a `main`, activar despliegues automáticos o modificar producción sin autorización específica.

Puedes implementar, probar y realizar commits locales dentro de la rama de trabajo.

---

# 5. Filosofía visual obligatoria

GastroOS debe sentirse como un producto comercial diseñado por un equipo profesional, inspirado en la calidad de las aplicaciones de Apple.

Toma como referencias conceptuales:

- macOS.
- iPadOS.
- Apple Human Interface Guidelines.
- Apple Settings.
- Apple Wallet.
- Apple App Store Connect.
- Aplicaciones nativas de productividad.
- Sistemas comerciales premium optimizados para iPad.

La inspiración debe reflejarse en:

- Claridad.
- Jerarquía.
- Precisión.
- Consistencia.
- Minimalismo funcional.
- Espaciado equilibrado.
- Tipografía legible.
- Navegación intuitiva.
- Animaciones naturales.
- Controles táctiles.
- Retroalimentación inmediata.
- Accesibilidad.
- Calidad de los pequeños detalles.

No quiero una copia literal de macOS o iOS.

GastroOS debe conservar su propia identidad comercial.

## 5.1. Diseños expresamente prohibidos

Evita:

- Apariencia genérica de dashboards generados por inteligencia artificial.
- Gradientes excesivos.
- Colores neón.
- Efectos luminosos innecesarios.
- Sombras exageradas.
- Glassmorphism aplicado indiscriminadamente.
- Bordes redondeados excesivos en todos los elementos.
- Tarjetas dentro de tarjetas.
- Badges utilizados como decoración.
- Iconos dentro de cuadrados de colores sin propósito.
- Encabezados gigantes.
- Espacios vacíos excesivos.
- Elementos decorativos que reduzcan el espacio operativo.
- Emojis utilizados como iconografía funcional.
- Colores arbitrarios por módulo.
- Componentes visuales diferentes para funciones equivalentes.
- Animaciones lentas.
- Efectos que perjudiquen la compatibilidad con dispositivos antiguos.
- Imágenes de stock innecesarias.
- Apariencia de plantilla administrativa genérica.

El sistema debe transmitir calidad mediante su estructura, precisión y coherencia, no mediante efectos decorativos.

---

# 6. Identidad visual y Design Tokens

Construye una identidad visual centralizada.

La skill Apple Design localizada debe tener prioridad en las decisiones estéticas, siempre que sus reglas sean compatibles con GastroOS, sus funciones comerciales, la accesibilidad y los dispositivos soportados.

## 6.1. Paleta de colores

Define una sola paleta para todos los módulos, incluyendo administración de plataforma.

Como referencia inicial, si la skill no establece una paleta propia, utiliza:

### Superficies

- Fondo general: `#F5F5F7`.
- Superficie principal: `#FFFFFF`.
- Superficie secundaria: `#F2F2F7`.
- Superficie elevada: `#FFFFFF`.
- Bordes y separadores: grises neutros suaves.

### Texto

- Texto principal: `#1D1D1F`.
- Texto secundario: gris neutro con contraste suficiente.
- Texto terciario: gris accesible según su contexto.
- Texto deshabilitado: tratamiento diferenciado.

### Acciones y estados

- Acento principal: un único color de marca.
- Éxito: verde.
- Advertencia: ámbar.
- Error y acciones destructivas: rojo.
- Información: azul.

Si la identidad existente de GastroOS o la skill determina un mejor color principal, consérvalo y unifícalo.

No mezcles indiscriminadamente morados, azules y otros colores de marca.

Todos los colores de texto, fondos y controles deberán comprobarse respecto a su contraste real. Los colores semánticos no podrán ser la única forma de comunicar un estado.

## 6.2. Tipografía

Utiliza una tipografía de sistema inspirada en Apple:

`-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif`

Si la skill establece otra tipografía adecuada y disponible legalmente, evalúa su uso.

No descargues ni distribuyas fuentes propietarias de Apple sin autorización o licencia adecuada.

Define una escala tipográfica limitada:

- 11–12 px: metadatos secundarios.
- 13 px: etiquetas y elementos compactos.
- 14–15 px: contenido general.
- 16–17 px: textos y controles principales.
- 20 px: encabezados de sección.
- 24–28 px: encabezados de página.
- 32 px: indicadores destacados cuando corresponda.

La escala debe adaptarse al contexto operativo.

Utiliza pesos normales, medios y semibold de forma consistente.

Los importes monetarios, cantidades, folios y datos numéricos deben utilizar números tabulares cuando sea posible.

Elimina la situación actual de más de 54 tamaños tipográficos y las escalas paralelas del panel administrativo.

## 6.3. Espaciado

Establece una escala global basada en múltiplos de cuatro:

- 4 px.
- 8 px.
- 12 px.
- 16 px.
- 20 px.
- 24 px.
- 32 px.
- 40 px.
- 48 px.

No utilices espaciados arbitrarios sin justificación.

Implementa variantes de densidad para:

- Interfaces administrativas.
- Punto de venta.
- Interfaces táctiles.
- Cocina.
- Tablas.
- Formularios.

## 6.4. Bordes y elevaciones

Establece una escala reducida de radios, por ejemplo:

- 6 px.
- 8 px.
- 12 px.
- 16 px.
- 20 px.
- Radio circular para elementos que realmente lo requieran.

Reduce los 21 radios existentes.

Define como máximo los niveles de elevación necesarios:

- Sin sombra.
- Elevación ligera.
- Panel flotante.
- Modal.

Elimina las 50 variantes de sombra identificadas.

## 6.5. Animaciones

Utiliza transiciones breves y naturales.

Duraciones orientativas:

- 100–150 ms: interacción inmediata.
- 180–220 ms: apertura de controles.
- 250–300 ms: diálogos y paneles.

Respeta `prefers-reduced-motion` donde exista soporte.

No animes operaciones comerciales de una forma que retrase la interacción del usuario.

## 6.6. Tokens técnicos

Centraliza las variables de:

- Colores.
- Tipografía.
- Alturas de línea.
- Espaciado.
- Bordes.
- Radios.
- Sombras.
- Dimensiones de controles.
- Ancho de navegación.
- Ancho de formularios.
- Ancho de modales.
- Z-index.
- Breakpoints.
- Duraciones.
- Estados interactivos.
- Densidades.
- Accesibilidad.
- Áreas seguras de pantalla.

Ninguna página nueva o migrada debe establecer su propio sistema de colores, tipografías o espaciados.

---

# 7. Arquitectura frontend del nuevo sistema visual

El proyecto utiliza, según la auditoría:

- Next.js 16.1.6.
- React 19.2.3.
- TypeScript.
- Supabase self-hosted.
- PostCSS.
- Webpack.
- CSS propio.
- Compatibilidad especial con Safari 12.

Verifica las versiones actuales antes de trabajar.

Aunque Tailwind está instalado, la auditoría indica que no se utiliza realmente.

**La decisión inicial será conservar CSS propio con Design Tokens y componentes React reutilizables, evitando una migración masiva de framework de estilos que ponga en riesgo Safari 12.**

Si existe una alternativa claramente superior y compatible dentro de la skill, documenta sus ventajas y comprueba su compatibilidad antes de introducirla.

Organiza el sistema en una arquitectura equivalente a:

```text
src/
  components/
    ui/
    layout/
    feedback/
    data-display/
    forms/
    navigation/
    commerce/
  styles/
    tokens.css
    foundations.css
    utilities.css
    components/
    layouts/
    modules/
    responsive.css
    print.css
```

Adapta esta estructura a las convenciones reales del proyecto.

No crees arquitecturas innecesariamente complejas.

Mantén compatibilidad con las clases existentes durante la migración progresiva.

El bloque de impresión deberá conservarse funcionalmente intacto.

---

# 8. Componentes globales obligatorios

Construye componentes reutilizables, accesibles y visualmente consistentes.

## 8.1. Controles

- Button.
- IconButton.
- ButtonGroup.
- Input.
- SearchInput.
- Textarea.
- Select.
- Checkbox.
- RadioGroup.
- Switch.
- NumberInput.
- CurrencyInput.
- FormField.
- SegmentedControl.

## 8.2. Navegación

- AppShell.
- Sidebar.
- MobileNavigation.
- NavigationItem.
- NavigationGroup.
- PageHeader.
- Breadcrumb.
- Tabs.
- BackButton.
- AccountMenu.
- DropdownMenu.

## 8.3. Presentación de información

- Card.
- StatCard.
- DataTable.
- ResponsiveList.
- ListRow.
- SectionHeader.
- Badge.
- StatusIndicator.
- Avatar.
- Divider.
- Pagination.
- FilterBar.
- Toolbar.
- ChartContainer.

## 8.4. Superposiciones

- Modal.
- Dialog.
- AlertDialog.
- Sheet.
- Drawer.
- Popover.
- Tooltip.
- ContextMenu.

## 8.5. Retroalimentación

- Toast.
- InlineAlert.
- EmptyState.
- ErrorState.
- LoadingState.
- Skeleton.
- Spinner.
- ProgressIndicator.
- ConnectionStatus.
- SuccessState.

## 8.6. Componentes comerciales

- ProductCard.
- ProductList.
- OrderItem.
- OrderSummary.
- OrderStatus.
- PaymentMethodSelector.
- MonetarySummary.
- QuantityControl.
- CashMovementRow.
- KitchenOrderCard.
- InventoryStockIndicator.

Crea variantes claramente tipadas.

Todos los componentes deben soportar los estados que correspondan:

- Normal.
- Hover.
- Focus visible.
- Active.
- Selected.
- Disabled.
- Loading.
- Error.
- Success.
- Read-only.

Los componentes equivalentes deben utilizar una única implementación central.

No instales una biblioteca pesada únicamente para resolver componentes sencillos.

---

# 9. Iconografía

Unifica completamente la iconografía.

La auditoría encontró:

- 155 SVG en línea.
- 11 componentes de iconos.
- Objetos de iconos independientes.
- Emojis.
- Caracteres de texto usados como iconos.

Establece un conjunto coherente de iconos lineales, inspirado en la claridad de SF Symbols.

Utiliza la librería ya disponible en el proyecto o una alternativa ligera y compatible, verificando sus dependencias.

No distribuyas recursos propietarios de Apple sin licencia.

Establece:

- Tamaños de 16, 20 y 24 px.
- Grosor de trazo consistente.
- Alineación óptica.
- Iconos reconocibles.
- Estados activos e inactivos.
- Etiquetas accesibles.
- Tooltips cuando sean necesarios.

No utilices iconos sin texto cuando su significado no sea evidente.

---

# 10. Rediseño integral de navegación

Reconstruye la presentación del shell de navegación sin alterar los permisos comerciales.

La propuesta inicial es:

### General

- Inicio.

### Operación

- Punto de venta.
- Órdenes.
- Cocina, cuando esté habilitada.
- Caja.

### Catálogo

- Menú.
- Recetas.
- Inventario.

### Análisis

- Analítica.
- Reportes.
- Auditoría, cuando exista permiso.

### Configuración

- Negocio.
- Equipo.
- Impresión.
- WhatsApp.
- Mi plan.

### Plataforma

- Administración, únicamente para usuarios autorizados.

## 10.1. Escritorio

Implementa una barra lateral inspirada en macOS:

- Grupos claramente diferenciados.
- Iconos y etiquetas.
- Indicador discreto de selección.
- Identidad del negocio.
- Acceso visible a cuenta y plan.
- Posibilidad de contraer cuando sea conveniente.
- Navegación clara y compacta.

Evita ocupar espacio operativo innecesario.

## 10.2. Tablet

La navegación debe mantener etiquetas comprensibles.

Corrige el problema actual del menú que muestra únicamente 13 iconos sin texto.

Utiliza un panel colapsable, drawer u otra solución adecuada al espacio.

## 10.3. Móvil

Diseña navegación adaptada al contexto.

Puedes utilizar navegación inferior para operaciones frecuentes y un menú adicional para los módulos secundarios, cuando resulte apropiado para el rol.

Evita duplicar barras de navegación, particularmente dentro del POS.

Respeta las áreas seguras del dispositivo.

## 10.4. Permisos

No conviertas la navegación en un mecanismo de autorización.

Debes:

- Conservar las guardas existentes.
- Respetar `hasPermission`.
- Respetar los overrides del negocio.
- Respetar roles y restricciones.
- Evitar mostrar accesos a módulos no autorizados.
- Verificar que navegar directamente a una URL no permita eludir permisos.

Las inconsistencias existentes de seguridad deben documentarse y tratarse por separado de los cambios puramente visuales.

No amplíes permisos para facilitar el acceso a una página.

---

# 11. Rediseño obligatorio de las 31 rutas existentes

El alcance mínimo corresponde al inventario auditado.

Cualquier ruta nueva detectada posteriormente debe incorporarse al mismo proceso.

## 11.1. Rutas públicas, autenticación y alta

### R01 — `/`

Conserva la lógica de redirección según la sesión.

No crees una pantalla innecesaria.

### R02 — `/login`

Rediseña completamente:

- Identidad GastroOS.
- Formulario de acceso.
- Acceso con Google.
- Recuperación de contraseña.
- Registro.
- Estados de carga.
- Errores.
- Campos de contraseña.
- Responsive.

Utiliza una composición premium, limpia y centrada en la autenticación.

Elimina la imagen actual si contiene marcas o sistemas comerciales ajenos.

No sustituyas la imagen por otra fotografía genérica innecesaria.

### R03 — `/register`

Rediseña:

- Formulario.
- Requisitos de contraseña.
- Validaciones.
- Confirmación.
- Aceptación de términos.
- Acceso con Google.
- Estados de éxito y error.

Corrige obligatoriamente el problema de contenido cortado a 1024×768 y 1366×768.

El usuario debe poder desplazarse y completar todo el registro.

### R04 — `/register/verify`

Diseña una pantalla clara de verificación de correo:

- Indicador visual.
- Explicación breve.
- Siguiente acción.
- Regreso al inicio de sesión.
- Estados disponibles actualmente.

### R05 — `/forgot-password`

Unifica su diseño con el login y registro.

### R06 — `/reset-password`

Rediseña la actualización de contraseña, sus requisitos, validaciones y confirmaciones.

### R07 — `/auth/callback`

Conserva la lógica de OAuth, confirmación de correo, sesiones y redireccionamientos.

No alteres su contrato.

### R08 — `/onboarding`

Crea una experiencia de incorporación guiada, inspirada en los asistentes de configuración de Apple.

Organiza correctamente:

- Tipo de negocio.
- Nombre.
- Modalidad restaurante o mostrador.
- Tipo de comida.
- Confirmación.

Conserva los campos, validaciones y operaciones existentes.

---

## 11.2. Pantallas legales y de cuenta

### R09 — `/terms`

Diseña una página legal legible:

- Ancho de lectura adecuado.
- Jerarquía tipográfica.
- Espaciado.
- Navegación de regreso.
- Responsive.

No alteres el contenido legal.

Resuelve el acceso desde el registro de forma controlada, sin exponer rutas protegidas ni modificar otras guardas.

### R10 — `/terms/accept`

Diseña una aceptación clara y coherente, conservando su versión y persistencia.

### R11 — `/account/blocked`

Pantalla de cuenta bloqueada con:

- Estado claramente comunicado.
- Explicación comprensible.
- Acciones disponibles.

Incluye una vía de contacto únicamente si existe una configuración o canal de soporte válido.

### R12 — `/account/suspended`

Aplica la misma estructura de estado de cuenta, conservando sus reglas y sondeo de reactivación.

### R13 — `/billing/upgrade`

Rediseña la pantalla de actualización de plan.

Debe mostrar de manera clara:

- Estado de la suscripción.
- Límites.
- Información existente del plan.
- Acciones disponibles.
- Razón de la restricción.

No inventes planes, precios, promociones ni funciones de pago.

Elimina el sistema visual paralelo utilizado actualmente.

---

## 11.3. Administración de plataforma

### R14 — `/admin`

Conserva su redireccionamiento.

### R15 — `/admin/businesses`

Rediseña completamente el panel administrativo.

Debe utilizar el mismo Design System de GastroOS, aunque su distribución esté adaptada a funciones administrativas.

Incluye:

- Buscador.
- Filtros.
- Ordenamiento.
- Tabla de negocios.
- Indicadores de suscripción.
- Estados de negocios.
- Exportación existente.
- Drawer de detalle.
- Información de actividad.
- Límites.
- Acciones de administración.
- Modificación de planes.
- Extensión de pruebas.
- Suspensión.
- Reactivación.
- Eliminación y restauración.

Separa visualmente las acciones normales y destructivas.

No modifiques las 11 RPC administrativas ni sus contratos como parte del rediseño.

---

## 11.4. Inicio

### R16 — `/dashboard`

Rediseña el dashboard para que funcione como centro de control del restaurante.

Organiza los indicadores existentes:

- Ventas de hoy.
- Ventas del turno.
- Ticket promedio.
- Estado de caja.
- Estado de suscripción.

Agrega accesos rápidos a módulos existentes, según los permisos.

Evita saturar el dashboard con tarjetas pequeñas, colores arbitrarios y gráficas de relleno.

Usa los datos reales disponibles.

No inventes métricas, porcentajes ni comparativas que no estén respaldados por el sistema.

Cuando sea útil, permite que los indicadores conduzcan a sus módulos relacionados, respetando los permisos.

---

# 12. Punto de venta: módulo de máxima prioridad

### R17 — `/dashboard/pos`

Este es el módulo más importante del producto.

Debe tener la calidad de una aplicación de punto de venta nativa para iPad.

No debe parecer una página web administrativa tradicional.

## 12.1. Distribución

En escritorio y tablet horizontal:

- Área de catálogo.
- Búsqueda.
- Categorías.
- Productos.
- Área de orden actual.
- Resumen monetario.
- Acciones principales.

En tablet vertical y móvil:

- Navegación contextual entre catálogo y orden.
- Acciones principales accesibles.
- Resumen visible cuando corresponda.
- Evitar barras duplicadas.
- Evitar desplazamientos horizontales generales.

## 12.2. Catálogo

Rediseña:

- Categorías.
- Tarjetas de productos.
- Precio.
- Nombre.
- Disponibilidad.
- Estados seleccionados.
- Densidad del catálogo.

Implementa búsqueda de productos por nombre y los campos realmente disponibles.

La búsqueda debe ser rápida y funcionar correctamente con acentos.

No inventes códigos de barras o SKU si esos campos no existen.

## 12.3. Adición de productos

La auditoría identificó que actualmente cada producto requiere abrir un modal.

Optimiza este flujo:

- Agregar directamente cuando no existan datos obligatorios pendientes.
- Permitir modificar cantidad.
- Permitir personalizar notas.
- Mantener acceso a opciones de personalización.
- Abrir el diálogo correspondiente cuando sea realmente necesario.

Conserva todas las validaciones y reglas comerciales.

No dupliques productos accidentalmente por pulsaciones rápidas.

## 12.4. Orden actual

Diseña:

- Lista de productos.
- Cantidades.
- Precios.
- Notas.
- Eliminación.
- Subtotal.
- Descuento.
- Total.

Mantén máxima legibilidad de importes y acciones.

No recalcules montos con fórmulas diferentes a las existentes.

## 12.5. Tipos de servicio

Unifica la selección de:

- Aquí.
- Para llevar.
- Domicilio.

Conserva los campos correspondientes:

- Cliente.
- Mesa.
- Teléfono.
- Dirección.
- Referencias.
- Pago con.
- Cambio.

Adapta dinámicamente el formulario al tipo de servicio.

## 12.6. Cobro

Rediseña completamente el modal de cobro:

- Total destacado.
- Métodos de pago existentes.
- Efectivo.
- Tarjeta.
- Transferencia.
- Descuentos.
- Motivos obligatorios.
- Cantidad recibida.
- Cambio.
- Confirmación.
- Estados de procesamiento.

Los botones deben evitar envíos duplicados.

No cierres el diálogo ni muestres éxito antes de confirmar el resultado real de la operación.

## 12.7. Cuentas abiertas

Rediseña las tarjetas y listas de cuentas abiertas.

Conserva:

- Folios.
- Cliente o mesa.
- Estado.
- Tiempo transcurrido.
- Indicadores SLA.
- Retomar cuenta.
- Finalizar.
- Ya salió.
- Cobrar.
- Cancelar.

Los estados deben ser reconocibles tanto por color como por texto.

## 12.8. Venta completada

Diseña una confirmación premium, discreta y rápida.

Incluye únicamente acciones existentes:

- Imprimir.
- Reimprimir.
- Continuar.
- Nueva venta, cuando corresponda.
- Información de la operación.

## 12.9. Teclado

Implementa navegación por teclado y atajos seguros para acciones frecuentes.

Los atajos no deben:

- Activarse mientras se escribe en campos de texto.
- Confirmar cobros accidentalmente.
- Saltarse validaciones.
- Ejecutar acciones destructivas sin confirmación.

Documenta todos los atajos.

## 12.10. Protección de lógica

Preserva estrictamente:

- Folios.
- Cálculos de subtotal y total.
- Descuentos.
- Cambio.
- Métodos de pago.
- Órdenes.
- Estados.
- Límites del plan.
- Actualización de inventario.
- Comunicación con cocina.
- Impresión.
- WhatsApp.
- Realtime.
- Polling de respaldo.

No reescribas el POS completo desde cero.

La auditoría identifica aproximadamente 1,665 líneas y 49 estados en la página. Trabaja mediante extracción controlada de componentes de presentación, conservando sus manejadores y lógica.

---

# 13. Órdenes

### R18 — `/dashboard/orders`

Transforma esta pantalla en un centro profesional de consulta de operaciones.

Incluye:

- Encabezado.
- Búsqueda.
- Filtros.
- Estados.
- Tabla en escritorio.
- Lista adaptable en móvil.
- Detalle de orden.
- Productos.
- Métodos de pago.
- Acciones de impresión.
- Cancelación.
- Anulación.
- Reembolso.

Sustituye todos los `alert()` nativos de este módulo por retroalimentación consistente.

Las acciones destructivas deben utilizar diálogos accesibles.

Corrige el enlace de detalle mediante `/dashboard/orders?open=ID`, conservando el control de permisos y validando la orden solicitada.

Si implementas paginación o amplías la consulta de las 50 órdenes actuales, hazlo de forma controlada, sin alterar el contrato comercial ni comprometer el rendimiento.

Conserva las RPC:

- `cancel_order`.
- `void_payment`.
- `refund_payment`.

No cambies su significado ni sus validaciones.

---

# 14. Analítica

### R19 — `/dashboard/analytics`

Rediseña:

- Indicadores de ingresos.
- Productos vendidos.
- Ranking de productos.
- Presentación de estadísticas.
- Estados de carga.
- Estados vacíos.

Utiliza gráficas minimalistas únicamente cuando faciliten la comprensión de los datos reales.

Evita colores excesivos y gráficas decorativas.

La presentación móvil debe ser legible sin desplazamiento horizontal general.

---

# 15. Cocina

### R20 — `/dashboard/kitchen`

Diseña un Kitchen Display System profesional.

Debe priorizar:

- Lectura a distancia.
- Identificación de comandas.
- Productos y cantidades.
- Notas especiales.
- Tiempo transcurrido.
- Estados.
- Prioridad.
- Acciones táctiles.
- Actualizaciones en tiempo real.

La estética de Apple debe adaptarse a un entorno de cocina, donde la legibilidad es más importante que el minimalismo extremo.

Corrige el problema crítico de Safari 12 y iPad mini 2 relacionado con `AudioContext`.

Implementa una detección compatible de:

- `AudioContext`.
- `webkitAudioContext`.

Si el audio no está disponible, la pantalla debe continuar funcionando sin sonido.

No permitas que un fallo de audio bloquee las comandas.

Respeta las restricciones de reproducción de audio del navegador.

Conserva el mecanismo de Realtime y polling de respaldo.

Corrige el problema de `100vh` dentro del layout.

Utiliza la altura real de la aplicación y las soluciones de compatibilidad existentes.

---

# 16. Caja

### R21 — `/dashboard/cash`

Rediseña completamente la operación de caja:

- Apertura.
- Fondo inicial.
- Turno activo.
- Balance.
- Ingresos.
- Egresos.
- Movimientos.
- Historial.
- Detalles.
- Cierre.
- Arqueo.

Los importes monetarios deben tener jerarquía clara.

El asistente de cierre debe conservar sus tres pasos:

1. Resumen.
2. Arqueo.
3. Cierre.

Rediseña el asistente con un progreso visual comprensible.

Conserva:

- Diferencias.
- Notas obligatorias.
- Umbrales.
- Fondo para siguiente turno.
- Validaciones.
- Confirmaciones.
- Impresión del corte.

Sustituye los `alert()` nativos.

No modifiques las fórmulas, cálculos ni RPC financieras.

---

# 17. Menú y catálogo

### R22 — `/dashboard/menu`

Rediseña el catálogo de productos.

Incluye:

- Búsqueda.
- Categorías.
- Filtros.
- Lista o cuadrícula según el contexto.
- Precio.
- Disponibilidad.
- Estado.
- Creación.
- Edición.
- Eliminación.
- Activación.
- Desactivación.
- Vinculación con inventario.

Centraliza los formularios de productos y categorías.

Facilita la administración de catálogos extensos.

Incorpora un acceso claro a Recetas cuando el usuario esté autorizado.

No agregues funcionalidades de negocio que no existan, como compras, proveedores o facturación, sin autorización.

---

# 18. Recetas

### R23 — `/dashboard/menu/recipes`

Rediseña:

- Selección de producto.
- Ingredientes.
- Cantidades.
- Unidades.
- Vinculación con inventario.
- Formulario de agregar ingrediente.

La interfaz debe explicar visualmente la relación entre producto e ingrediente.

Conserva exactamente las reglas de cantidades, unidades y relaciones existentes.

Elimina su condición de página huérfana mediante navegación autorizada desde el catálogo.

---

# 19. Inventario

### R24 — `/dashboard/inventory`

Diseña un sistema de inventario profesional.

Incluye:

- Buscador.
- Filtros.
- Categorías.
- Nombre.
- Unidad.
- Existencias.
- Stock mínimo.
- Estado de disponibilidad.
- Alta de ítems.
- Movimientos.
- Entradas.
- Salidas.
- Ajustes.
- Mermas.
- Desactivación.

Utiliza indicadores claros de existencias bajas y agotadas.

Centraliza las tablas y formularios.

Conserva las operaciones actuales.

La auditoría identificó que algunas actualizaciones de stock no son atómicas. Registra ese riesgo como deuda técnica crítica.

No introduzcas modificaciones improvisadas al procesamiento de inventario durante el rediseño.

Cualquier cambio de atomicidad requiere una intervención técnica separada, pruebas de concurrencia y autorización para modificar la lógica de datos.

---

# 20. Reportes

### R25 — `/dashboard/reports`

Rediseña los reportes existentes:

- Ingresos.
- Gastos.
- Utilidad.
- Ticket promedio.
- Ventas por día.
- Gastos por categoría.
- Productos destacados.

Unifica la presentación con Analítica.

No elimines ni fusiones permanentemente las rutas de Reportes y Analítica sin autorización.

Organiza ambas dentro de un mismo grupo de navegación y conserva sus funcionalidades.

Si los datos de gastos existen pero no hay una interfaz para registrarlos, no inventes una nueva operación comercial. Documenta la limitación.

---

# 21. Auditoría

### R26 — `/dashboard/audit`

Rediseña:

- Filtros.
- Rango de fechas.
- Tipos de acción.
- Entidades.
- Tabla.
- Paginación.
- Detalle de registro.
- Metadatos.

Convierte términos técnicos innecesarios en etiquetas comprensibles.

Cuando el JSON sea necesario para soporte técnico, preséntalo en una sección avanzada.

Conserva toda la información original.

Verifica la coherencia entre permisos de navegación y acceso real a la página.

---

# 22. Equipo

### R27 — `/dashboard/settings/team`

Rediseña la administración del personal utilizando patrones inspirados en Apple Settings.

Incluye:

- Lista de empleados.
- Nombre.
- Datos de contacto.
- Rol.
- Estado.
- Alta.
- Cambio de rol.
- Activación.
- Desactivación.
- Límites del plan.

Los roles deben presentarse con etiquetas claras, sin colores arbitrarios.

Conserva el endpoint de creación de empleados y todas las restricciones.

No modifiques las credenciales, roles disponibles ni reglas de acceso.

---

# 23. WhatsApp

### R28 — `/dashboard/settings/whatsapp`

Rediseña:

- Estado de conexión.
- Vinculación.
- Código de vinculación.
- Instrucciones.
- Mensaje de prueba.
- Desvinculación.
- Notificaciones.
- Plantillas.
- Variables.
- Vista previa.
- Historial.
- Reintentos.

Diseña una experiencia de conexión guiada y comprensible.

Los estados deben diferenciar claramente:

- Conectado.
- Desconectado.
- En proceso.
- Error.
- Otros estados reales disponibles.

No simules estados de conexión.

No modifiques el servicio de WhatsApp, la administración de sesiones ni el contrato del bot.

No envíes mensajes de prueba a clientes reales durante las verificaciones.

---

# 24. Impresión

### R29 — `/dashboard/settings/printing`

Organiza esta pantalla como una configuración profesional de dispositivos.

Incluye:

- Estado del agente.
- Vinculación.
- Generación de clave.
- Revocación.
- Descarga.
- Prueba de impresión.
- Configuración del ticket.
- Tamaño de papel.
- Copias.
- Impresión automática.
- Vista previa.
- Cola.
- Reimpresión.
- Cancelación.

Separa configuración general, diseño del ticket y estado de trabajos.

La vista previa debe respetar los tamaños reales de 58 y 80 mm.

No modifiques:

- El contrato ESC/POS.
- El agente instalado.
- Los endpoints de impresión.
- El formato de comunicación.
- La lógica de cola.
- Los identificadores necesarios para imprimir.

Conserva obligatoriamente:

- `#ticket-root`
- `#closing-ticket-root`
- `@media print`
- `lib/print/ticket.ts`
- Contratos de `/api/print-agent/*`

---

# 25. Configuración del negocio

### R30 — `/dashboard/settings/business`

Crea una experiencia de configuración inspirada en Apple Settings:

- Secciones agrupadas.
- Filas.
- Títulos breves.
- Descripciones.
- Switches.
- Estados.
- Confirmación.
- Retroalimentación inmediata.

Conserva:

- Activación de cocina.
- Overrides de permisos.
- Configuraciones existentes.
- RPC correspondientes.

Los cambios deben reflejar su resultado real.

Si una operación falla, revierte el estado visual optimista cuando corresponda.

---

# 26. Mi plan

### R31 — `/dashboard/settings/plan`

Rediseña completamente la información de suscripción.

Incluye:

- Plan actual.
- Estado.
- Fechas.
- Límites.
- Consumo.
- Productos.
- Ventas.
- Usuarios.
- Acciones disponibles.

Utiliza barras de progreso solamente donde existan límites cuantificables reales.

No inventes precios ni nuevos planes.

Permite acceder a esta sección desde una ubicación claramente identificable y autorizada.

---

# 27. Interfaces sin ruta propia

Rediseña obligatoriamente los 30 modales, drawers y diálogos inventariados.

No dejes interfaces secundarias con estilos antiguos.

Incluye:

- Personalización de producto.
- Cobro.
- Venta completada.
- Límites.
- Cancelaciones.
- Reembolsos.
- Anulaciones.
- Alta de productos.
- Alta de categorías.
- Ingredientes.
- Alta de inventario.
- Movimientos.
- Cierre de caja.
- Detalles de caja.
- Alta de empleados.
- Cambio de rol.
- Configuraciones.
- Diálogos administrativos.
- Drawer de negocios.
- Confirmaciones.
- Vistas previas.
- Tickets.
- Comprobantes.

Utiliza una familia centralizada de componentes de superposición.

Reglas:

- Encabezados claros.
- Acciones consistentes.
- Cierre accesible.
- Gestión de foco.
- Cierre con `Esc` cuando sea seguro.
- Restauración del foco.
- Desplazamiento interno.
- Bloqueo correcto del fondo.
- Adaptación móvil.
- Confirmaciones destructivas diferenciadas.

No cierres automáticamente formularios con datos sin guardar sin advertir cuando corresponda.

No fuerces una confirmación redundante para cada interacción normal.

---

# 28. Notificaciones y estados del sistema

Elimina progresivamente las llamadas nativas a `alert()` y `confirm()` identificadas en la auditoría.

Sustitúyelas según su propósito:

- Toast para información breve.
- InlineAlert para errores de formulario.
- Dialog para decisiones.
- AlertDialog para operaciones críticas.
- EmptyState para ausencia de información.
- Skeleton para cargas iniciales.
- Spinner para operaciones breves.
- ErrorState para fallos de página.

Las notificaciones deben:

- Ser comprensibles.
- Evitar jerga técnica.
- No mostrar datos sensibles.
- No anunciar éxitos falsos.
- No bloquear innecesariamente el trabajo.
- Mantenerse visibles cuando requieran una acción.
- Ofrecer reintento cuando sea posible.

Unifica el español de la interfaz.

Utiliza términos comerciales comprensibles, como:

- Anular pago.
- Reembolsar.
- Cancelar orden.
- Información adicional.

Conserva la terminología técnica interna cuando sea necesaria para soporte o auditoría.

---

# 29. Estados especiales y páginas de error

Implementa interfaces coherentes para:

- Página no encontrada.
- Error de aplicación.
- Error de módulo.
- Sin conexión.
- Sesión vencida.
- Falta de permisos.
- Cuenta suspendida.
- Cuenta bloqueada.
- Límite alcanzado.
- Sin resultados.
- Carga inicial.
- Error de consulta.

Utiliza los mecanismos de error y carga adecuados de Next.js.

No permitas que las páginas de error expongan:

- Stack traces.
- Credenciales.
- Tokens.
- Consultas sensibles.
- Información interna de infraestructura.

Las acciones de recuperación deben respetar las restricciones del usuario.

---

# 30. Compatibilidad obligatoria con iPad mini 2 y Safari 12

Esta condición es prioritaria.

La auditoría indica que GastroOS está preparado específicamente para dispositivos antiguos, incluyendo iOS 12.

No puedes sacrificar compatibilidad por obtener una apariencia más moderna.

Preserva y verifica:

- `browserslist`.
- Configuración de Webpack.
- `polyfills.ts`.
- `postcss/legacy-safari.cjs`.
- Script `no-flexgap`.
- Variable `--app-h`.
- Metadatos PWA.
- Modo pantalla completa.

No introduzcas funcionalidades CSS o JavaScript incompatibles sin una alternativa funcional.

Presta especial atención a:

- Flexbox gap.
- `inset`.
- `aspect-ratio`.
- `color-mix()`.
- Selectores modernos.
- `100dvh`.
- `structuredClone`.
- `crypto.randomUUID`.
- Web Audio API.
- APIs de animación.
- Controles de diálogo nativos modernos.

Evita depender exclusivamente de `backdrop-filter` o efectos de vidrio.

Si utilizas mejoras visuales modernas, impleméntalas como mejoras progresivas sobre una base funcional compatible.

Si una dependencia de la skill Apple Design requiere un navegador más moderno, adapta sus principios mediante CSS compatible.

No actualices los requisitos mínimos del navegador.

---

# 31. Responsive obligatorio

Verifica todas las pantallas en:

- 1920×1080.
- 1440×900.
- 1366×768.
- 1180×820.
- 1024×768.
- 768×1024.
- 390×844.
- 360×780.

Incluye:

- Escritorio.
- Laptop.
- iPad horizontal.
- iPad vertical.
- Tablet.
- Teléfono.

Implementa diseños contextuales, no únicamente reducciones proporcionales del escritorio.

Los módulos administrativos pueden utilizar mayor densidad de información.

El POS y Cocina deben aprovechar la totalidad del espacio operativo.

No debe existir desplazamiento horizontal general.

Cuando una tabla extensa requiera desplazamiento horizontal, este debe quedar contenido y ser evidente.

Verifica especialmente:

- Modales.
- Teclado virtual.
- Formularios.
- Navegación.
- Acciones fijas.
- Altura disponible.
- Tablas.
- Paneles.
- Áreas seguras.
- Interacciones táctiles.

---

# 32. Accesibilidad

Aplica criterios WCAG 2.2 AA pertinentes al producto.

Incluye:

- Contraste suficiente.
- Etiquetas de formulario.
- Foco visible.
- Navegación por teclado.
- Nombres accesibles.
- Mensajes de error asociados.
- Orden lógico de tabulación.
- Gestión de foco en modales.
- Estados seleccionados identificables.
- Retroalimentación accesible.
- Reducción de movimiento.
- Controles táctiles adecuados.

Utiliza objetivos táctiles de aproximadamente 44 px o superiores en acciones importantes.

En interfaces de alta densidad, adapta las dimensiones sin sacrificar accesibilidad.

Elimina el bloqueo general del zoom si es posible sin introducir regresiones operativas. Resuelve los problemas de zoom accidental mediante controles y comportamiento adecuados, no sacrificando innecesariamente la accesibilidad de todo el sistema.

No dependas exclusivamente del color para expresar estados.

---

# 33. Rendimiento

El rediseño no puede volver más lento el sistema.

Presta especial atención a:

- Tamaño del JavaScript.
- Cantidad de dependencias.
- Renderizaciones innecesarias.
- Búsquedas.
- Tablas extensas.
- Catálogo del POS.
- Actualizaciones de Cocina.
- Suscripciones Realtime.
- Animaciones.
- Sombras.
- Efectos de desenfoque.
- CSS duplicado.
- Recursos gráficos.

Compara el rendimiento antes y después cuando el entorno permita realizar mediciones válidas.

No inventes métricas.

No introduzcas bibliotecas pesadas de animación para transiciones sencillas.

No añadas consultas redundantes a Supabase para obtener información que ya está disponible.

Los estados de carga deben comunicar progreso sin retrasar artificialmente la interfaz.

---

# 34. Seguridad y preservación de funcionalidades

El objetivo es rediseñar, no sustituir la arquitectura comercial.

No modifiques innecesariamente:

- Autenticación.
- Supabase Auth.
- OAuth.
- Sesiones.
- RLS.
- RPC.
- Contratos API.
- Base de datos.
- Folios.
- Estados de órdenes.
- Cálculos.
- Inventario.
- Pagos.
- Caja.
- Suscripciones.
- Impresión.
- WhatsApp.
- Realtime.

La auditoría identifica riesgos de seguridad que debes registrar y revisar:

1. Endpoint `/api/test-inventory` con capacidad de crear datos reales.
2. Páginas sin guardas propias de rol.
3. Overrides de permisos que no llegan al menú.
4. Diferencias de autorización entre menú y página.
5. Actualizaciones de inventario no atómicas.

No utilices estos hallazgos como justificación para reconstruir el backend.

Si un problema crítico afecta las pruebas, aísla el riesgo en el entorno local.

Documenta las correcciones de seguridad propuestas y distingue claramente las que requieren cambios de backend, RLS o base de datos.

No ejecutes cambios de producción sin autorización.

---

# 35. Orden obligatorio de implementación

Trabaja por fases internas, pero continúa automáticamente de una fase a otra cuando las verificaciones sean satisfactorias.

## Fase A — Descubrimiento y preparación

- Localizar la skill Apple Design.
- Analizar BarberSistem.
- Leer la auditoría.
- Actualizar inventario.
- Preparar rama.
- Registrar línea base.
- Preparar pruebas locales.

## Fase B — Fundamentos visuales

- Design Tokens.
- Tipografía.
- Paleta.
- Iconografía.
- Espaciado.
- Componentes globales.
- Compatibilidad.

## Fase C — Layouts y navegación

- AuthLayout.
- AppShell.
- Sidebar.
- PageLayout.
- WorkspaceLayout.
- Navegación móvil.
- Navegación por rol.
- Administración.

## Fase D — Operaciones prioritarias

- POS.
- Cocina.
- Registro.
- Órdenes.
- Caja.

## Fase E — Administración comercial

- Inicio.
- Menú.
- Recetas.
- Inventario.
- Analítica.
- Reportes.
- Auditoría.

## Fase F — Configuración

- Equipo.
- Negocio.
- WhatsApp.
- Impresión.
- Mi plan.
- Administración de plataforma.

## Fase G — Autenticación y estados especiales

- Login.
- Recuperación.
- Nueva contraseña.
- Verificación.
- Onboarding.
- Términos.
- Bloqueos.
- Suspensiones.
- Suscripciones.
- Errores.

## Fase H — Interfaces secundarias

- Modales.
- Formularios.
- Drawers.
- Toasts.
- Confirmaciones.
- Estados de carga.
- Estados vacíos.
- Tickets.
- Vistas previas.

## Fase I — Consolidación

- Eliminar duplicados CSS realmente obsoletos.
- Consolidar iconos.
- Eliminar estilos arbitrarios.
- Reducir inconsistencias.
- Revisar accesibilidad.
- Revisar responsive.
- Revisar rendimiento.

## Fase J — Verificación integral

- Compilación.
- TypeScript.
- Pruebas funcionales.
- Pruebas visuales.
- Pruebas por rol.
- Pruebas comerciales.
- Evidencias.
- Informe final.

No consideres una fase terminada si todavía existen regresiones conocidas introducidas por ella.

---

# 36. Pruebas funcionales obligatorias

Utiliza datos ficticios y un entorno aislado.

No generes ventas, cobros, mensajes, impresiones o movimientos sobre producción.

Verifica, como mínimo:

### Autenticación

- Inicio de sesión.
- Registro.
- Recuperación de contraseña.
- Verificación.
- Onboarding.
- Términos.
- Redirecciones.
- Cierre de sesión.

### Punto de venta

- Buscar producto.
- Agregar producto.
- Modificar cantidad.
- Eliminar producto.
- Agregar notas.
- Seleccionar tipo de servicio.
- Guardar cuenta.
- Retomar cuenta.
- Enviar a cocina.
- Finalizar.
- Cobrar.
- Aplicar descuento.
- Calcular cambio.
- Cancelar.
- Imprimir.

### Cocina

- Recibir comandas.
- Actualizar estado.
- Mostrar tiempos.
- Realtime.
- Funcionamiento sin audio.
- Recuperación de conexión.

### Caja

- Apertura.
- Fondo inicial.
- Entrada.
- Salida.
- Arqueo.
- Diferencia.
- Cierre.
- Ticket.

### Inventario

- Crear ítem.
- Registrar entrada.
- Registrar salida.
- Ajustar.
- Registrar merma.
- Vincular producto.
- Conservar consistencia de stock.

### Órdenes

- Consultar.
- Buscar.
- Abrir detalle.
- Cancelar.
- Anular.
- Reembolsar.
- Reimprimir.

### Configuración

- Crear empleado.
- Cambiar rol.
- Activar y desactivar.
- Cambiar configuraciones.
- Ver límites.
- Consultar WhatsApp.
- Consultar impresión.
- Consultar suscripción.

### Administración

- Buscar negocios.
- Filtrar.
- Consultar detalles.
- Operaciones de suscripción.
- Acciones permitidas.
- Restricciones.

Si una prueba necesita un servicio externo que no está disponible, utiliza un mecanismo de pruebas aislado apropiado y documenta claramente qué se verificó y qué quedó pendiente.

No des por aprobadas integraciones reales mediante una simulación.

---

# 37. Pruebas visuales automatizadas

Utiliza Playwright o las herramientas de navegador disponibles.

La auditoría anterior únicamente pudo verificar visualmente 4 de las 28 pantallas con interfaz.

Debes intentar completar las 24 pendientes utilizando sesiones de prueba autorizadas.

Prepara, si el entorno lo permite:

- Usuario propietario.
- Usuario administrador.
- Demás roles reales del negocio.
- Administrador de plataforma.
- Negocio con cocina habilitada.
- Negocio sin cocina.
- Caja abierta.
- Caja cerrada.
- Catálogo con productos.
- Catálogo vacío.
- Inventario con existencias.
- Órdenes abiertas.
- Diferentes estados de suscripción.

Para cada página verifica:

- Renderizado.
- Navegación.
- Responsive.
- Errores de consola.
- Desbordamiento.
- Formularios.
- Acciones.
- Estados.
- Permisos.
- Componentes secundarios.

Genera capturas antes y después siempre que sea posible.

No confundas una prueba de WebKit moderno con una prueba real de Safari 12.

Si no tienes acceso a un iPad físico con iOS 12, documenta la limitación y realiza verificaciones de compatibilidad estática y pruebas con los navegadores disponibles.

---

# 38. Matriz de cobertura

Genera una matriz que incluya todas las rutas e interfaces.

Por cada elemento registra:

- ID.
- Ruta.
- Módulo.
- Archivo.
- Estado anterior.
- Cambios realizados.
- Componentes migrados.
- Compatibilidad.
- Responsive.
- Accesibilidad.
- Pruebas funcionales.
- Evidencia visual.
- Riesgos.
- Estado final.

Utiliza estados explícitos:

- Pendiente.
- En implementación.
- Implementado.
- Verificado.
- Bloqueado.
- No aplica.

No marques como verificada una ruta que únicamente fue inspeccionada en código.

No declares un 100 % de cobertura si quedan pruebas pendientes.

---

# 39. Documentación permanente

Crea un directorio:

`docs/apple-design-system/`

Incluye:

- `00-RESUMEN.md`
- `01-SKILL-Y-REFERENCIAS.md`
- `02-IDENTIDAD-VISUAL.md`
- `03-DESIGN-TOKENS.md`
- `04-COMPONENTES.md`
- `05-LAYOUTS-Y-NAVEGACION.md`
- `06-REGLAS-DE-DISENO.md`
- `07-REDISENO-POR-RUTA.md`
- `08-RESPONSIVE.md`
- `09-COMPATIBILIDAD-SAFARI12.md`
- `10-ACCESIBILIDAD.md`
- `11-PRUEBAS-FUNCIONALES.md`
- `12-MATRIZ-DE-COBERTURA.md`
- `13-RENDIMIENTO.md`
- `14-RIESGOS-Y-PENDIENTES.md`
- `15-INFORME-FINAL.md`
- `capturas/antes/`
- `capturas/despues/`

La documentación debe corresponder al código realmente implementado.

No generes documentación de componentes inexistentes.

---

# 40. Creación de una skill propia de GastroOS

Una vez implementado el nuevo sistema visual, crea una skill reutilizable específica del proyecto.

Nombre sugerido:

`gastroos-apple-design`

Utiliza la estructura de skills compatible con el agente y el repositorio.

Por ejemplo:

```text
.agents/
  skills/
    gastroos-apple-design/
      SKILL.md
      references/
        design-tokens.md
        components.md
        layouts.md
        navigation.md
        responsive.md
        accessibility.md
        safari12.md
        commercial-interfaces.md
```

Adapta la ubicación a las convenciones reales del proyecto.

Esta skill debe establecer:

- Identidad visual.
- Tokens obligatorios.
- Componentes autorizados.
- Patrones de interfaz.
- Reglas de navegación.
- Iconografía.
- Espaciado.
- Tipografía.
- Estados.
- Responsive.
- Accesibilidad.
- Compatibilidad.
- Reglas para POS.
- Reglas para Cocina.
- Reglas para formularios.
- Reglas para nuevas páginas.
- Prácticas prohibidas.

Actualiza las instrucciones del proyecto, cuando corresponda, para que cualquier agente que realice cambios de frontend consulte obligatoriamente esta skill.

El objetivo es impedir que futuros módulos vuelvan a introducir estilos independientes o inconsistentes.

---

# 41. Controles de calidad del Design System

Implementa mecanismos razonables de validación para detectar:

- Nuevos colores hardcodeados.
- Variables CSS inexistentes.
- Componentes visuales duplicados.
- Uso innecesario de estilos inline.
- Llamadas nuevas a `alert()` y `confirm()`.
- Incompatibilidades CSS relevantes.
- Uso de iconos inconsistentes.
- Errores de TypeScript.
- Regresiones de accesibilidad.

Puedes utilizar scripts de verificación o reglas existentes de lint.

No introduzcas herramientas complejas si el objetivo puede cumplirse con mecanismos sencillos.

Permite excepciones justificadas, como estilos dinámicos, gráficas, impresión y compatibilidad.

Documenta las excepciones.

---

# 42. Criterios de aceptación final

El rediseño se considerará aceptable únicamente cuando:

1. Todas las rutas existentes hayan sido consideradas.
2. Todas las páginas con interfaz utilicen el Design System.
3. No existan módulos visualmente aislados.
4. El panel administrativo comparta la identidad principal.
5. Los componentes equivalentes estén centralizados.
6. El POS sea más rápido de utilizar.
7. Cocina no se bloquee por incompatibilidad de audio.
8. El registro funcione en pantallas de poca altura.
9. Los modales compartan patrones coherentes.
10. Las notificaciones sean consistentes.
11. La navegación respete roles.
12. Los formularios sean accesibles.
13. El responsive esté comprobado.
14. Se conserven los flujos comerciales.
15. Se mantengan los contratos de impresión.
16. Se mantenga la integración con WhatsApp.
17. Se mantenga la compatibilidad prevista con Safari 12.
18. La compilación sea satisfactoria.
19. Se hayan documentado las pruebas pendientes.
20. Exista una skill permanente para futuras ampliaciones.

Los objetivos de calidad visual y consistencia deben aproximarse a 9/10, pero cualquier evaluación final debe estar respaldada por criterios y evidencias reales.

No asignes calificaciones perfectas automáticamente.

---

# 43. Reglas de ejecución autónoma

Tienes autorización para:

- Inspeccionar el código.
- Localizar skills.
- Analizar proyectos de referencia en modo lectura.
- Rediseñar componentes.
- Crear componentes reutilizables.
- Modificar CSS.
- Refactorizar presentación.
- Reorganizar layouts.
- Mejorar navegación autorizada.
- Mejorar accesibilidad.
- Mejorar responsive.
- Corregir fallos de interfaz.
- Ejecutar pruebas locales.
- Generar documentación.
- Crear commits locales.
- Crear la skill de GastroOS.

No tienes autorización implícita para:

- Eliminar módulos existentes.
- Modificar datos de producción.
- Modificar esquemas de base de datos.
- Desactivar mecanismos de seguridad.
- Cambiar reglas comerciales.
- Alterar cálculos financieros.
- Cambiar precios de suscripciones.
- Cambiar integraciones externas.
- Modificar otros proyectos.
- Exponer secretos.
- Hacer push o merge a `main`.
- Desplegar en producción.

Si detectas un bloqueo en una funcionalidad, documenta el problema y continúa con las áreas independientes.

No te detengas por decisiones visuales menores.

Utiliza la skill, los principios establecidos y el contexto comercial para resolverlas.

Cuando exista una decisión que implique cambiar seguridad, lógica financiera, datos reales o contratos externos, no improvises.

---

# 44. Informe final obligatorio

Al finalizar, entrega un informe que incluya:

- Skill localizada y utilizada.
- Principios visuales adoptados.
- Cambios respecto a BarberSistem.
- Rama y commits realizados.
- Rutas rediseñadas.
- Páginas verificadas.
- Componentes creados.
- Componentes migrados.
- Formularios migrados.
- Modales migrados.
- Hallazgos corregidos de los 54 originales.
- Hallazgos pendientes.
- Inconsistencias eliminadas.
- Resultados de compilación.
- Resultados de TypeScript.
- Pruebas funcionales.
- Pruebas visuales.
- Pruebas por rol.
- Resultados responsive.
- Compatibilidad con Safari 12.
- Comparativas de rendimiento verificadas.
- Riesgos.
- Capturas antes y después.
- Ubicación de la nueva skill.
- Instrucciones para mantener el sistema de diseño.
- Estado de preparación para un futuro despliegue.

Explica cualquier limitación real.

Diferencia claramente:

- Implementado.
- Probado.
- Verificado visualmente.
- Pendiente.
- Bloqueado.

No afirmes que algo funciona si no existen evidencias suficientes.

---

# 45. Instrucción de inicio

Comienza inmediatamente.

Primero localiza la skill Apple Design del proyecto de barberías, revisa la auditoría completa y prepara el entorno de trabajo.

Después, ejecuta todas las fases de implementación de forma progresiva.

No respondas únicamente con un plan de trabajo.

No te limites a crear el Design System sin aplicarlo.

No rediseñes únicamente el dashboard.

No finalices después de las primeras páginas.

Debes transformar integralmente GastroOS y aplicar una misma identidad visual a todas sus interfaces.

El objetivo final es que, independientemente de la ruta, pantalla, módulo, dispositivo o rol utilizado, GastroOS se perciba como un solo producto profesional, cuidadosamente diseñado y construido bajo estándares consistentes inspirados en Apple.

Prioriza siempre la funcionalidad comercial, la velocidad operativa, la estabilidad y la accesibilidad.

Ejecuta el trabajo completo dentro de los límites autorizados.