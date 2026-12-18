# GastroOS — Entrega final

**Fecha:** 16 de diciembre de 2026 · **Rama:** `hardening/candidato-local` · **Sin push, merge ni despliegue.**

Este informe tiene dos partes: **A. Modo «Food truck · Una persona»** (lo nuevo) y **B. Endurecimiento y rediseño anterior**, que sigue vigente.

# D. Apartado «Clientes» con direcciones guardadas (octavo encargo)

Escrito para: el propietario que decide si se publica. Solo local; sin push, producción ni mensajes reales.

## Qué hay
- **Administración → Catálogo → Clientes** (`/dashboard/customers`, solo dueño y administrador): lista (solo número, o número con nombre), búsqueda por nombre o teléfono, «Nuevo cliente», editar nombre y teléfono, y por cada dirección: dirección escrita, referencias, ubicación (pegar enlace de Google Maps o coordenadas; «Abrir mapa») y «Proponer primero esta dirección». La ubicación GPS que manda el cliente al bot se conserva y se puede abrir.
- **POS**: al escribir el teléfono completo aparecen solos nombre, dirección y referencias (sin pisar lo ya escrito; si se corrige el número se quitan). Por nombre se ofrece la sugerencia. En Domicilio la dirección y la referencia siempre están visibles y se editan solo para ese pedido.
- **Bot**: con dirección guardada y servicio a domicilio pregunta «¿Te lo llevamos a *…*? Referencia: … Respóndeme sí, o mándame la otra dirección (o tu ubicación)». Si confirma, resumen, confirmación y pedido llevan dirección, referencia y mapa guardados. Si da otra, se usa la nueva sin la referencia ni el mapa viejos.
- Ticket e impresión: mismos campos (`delivery_address`, `delivery_reference`); sin cambio de formato.

## Reglas (para que las apruebes)
- Permisos: dueño y administrador escriben (por funciones de la base); el cajero solo lee para vender; otro negocio no ve ni cambia nada (RLS + función comprueba el rol).
- **Qué actualiza la dirección guardada**: lo que escribe el negocio no se pisa nunca (nombre, referencia ni mapa); un pedido solo suma uso y, si la dirección no tenía ubicación, completa el GPS. Una dirección distinta se guarda aparte (nunca reemplaza). Lo aprendido de pedidos (no escrito por el negocio) se actualiza como hasta hoy. Se propone primero la «principal»; si no hay, la más reciente.
- Teléfono repetido al editar: mensaje claro con el nombre del otro cliente; no se fusiona ni borra nada. Nombre repetido sin teléfono: igual.
- Las referencias escritas por el negocio las ve el cliente cuando el bot le confirma su dirección.
- No hay botón de borrar direcciones ni clientes (no se pidió).

## Error conocido corregido
Poner teléfono a un cliente que existía sin él daba error 27000 (el trigger tocaba la orden que se guardaba). La fusión pasó a un trigger AFTER (`merge_customer_after_order`); además conserva lo escrito por el negocio.

## Migración y despliegue
1. Respaldo, y `supabase/customers-admin.sql` (idempotente; columnas nuevas nulas/falsas, copia lat/lng de referencias existentes sin tocarlas; no altera datos). La app publicada sigue funcionando con la migración aplicada (probado: lecturas y altas con las columnas antiguas).
2. Después, publicar main (app web). Con la migración sin aplicar, el POS no encuentra clientes (consulta columnas nuevas) y el bot pregunta datos normal: por eso va primero la migración.
3. **No se despliega `services/whatsapp-bot`** (sin cambios).
- Reversa: `supabase/customers-admin-rollback.sql` (quita funciones y trigger nuevos, restaura la función anterior; deja columnas y datos; vuelve el error 27000).
- Dispositivos sin internet: las copias locales viejas siguen sirviendo (campos nuevos opcionales); se actualizan a los 5 min de abrir con internet. Un pedido hecho sin internet no cambia lo escrito por el negocio.

## Resultados (local)
- tsc limpio; design QA `--strict` sin bloqueantes; `check-compat` 0 problemas (110 JS, 9 CSS); unitarias 6/6 archivos sin fallas; eslint: 1 error previo (TicketPreview) y 1 aviso previo.
- Base: `tests/db/*.test.mjs` 63/63 (nuevo `customers.test.mjs`: permisos, otro negocio, duplicados, no pisar, fusión sin 27000, compatibilidad con la app publicada); reversa y re-aplicación probadas.
- Bot: `tests/bot/address.test.mjs` 6/6 con el servicio real y la base local, IA y envío simulados (no salió ningún mensaje): confirmar, dar otra, cambiar tras confirmar, IA que repite la dirección, mandar ubicación, solo GPS guardado.
- Pantallas: `tests/sales/customers.mjs` 5/5 (admin editar y duplicado, POS autocompletado en escritorio/tablet/teléfono, cajero sin acceso) sin desbordes ni errores de página. Capturas: `docs/entrega-capturas/clientes/`.
- Ventas existentes: `tests/sales/flows.mjs` 24/24.

## Eliminar clientes y direcciones (añadido el mismo día)

- En la ficha de «Clientes» (dueño y administrador): **Eliminar cliente** (confirma con nombre, teléfono, cuántas direcciones y cuántos pedidos tiene) y, dentro de cada dirección, **Eliminar dirección**. El cajero no puede (la función de la base lo rechaza aunque lo intente por fuera).
- **Pedidos intactos**: `orders.customer_id` ya era `ON DELETE SET NULL`; el pedido conserva su copia de nombre, teléfono y dirección. Hallazgo: ese desvínculo disparaba los triggers de `orders` y movía `updated_at` y borraba `wa_late_at` (aviso tardío). La migración los ajusta para ignorar cambios donde solo cambia `customer_id`. Probado: el pedido queda idéntico campo por campo (entregado, listo, con aviso tardío); reportes y tickets leen esas copias, no al cliente.
- **Después de eliminar**: si vuelve a pedir (POS o bot) se crea como cliente nuevo (conteo 1, sin lo escrito por el negocio). La copia local del POS sin internet deja de ofrecerlo al renovarse (cada 5 min con internet, reemplaza la lista completa). Una venta guardada sin internet no lleva `customer_id` (lo pone la base), y se probó que una con un id ya eliminado sube sin error.
- **Bot**: lo trata como cliente nuevo (pregunta dirección y nombre). `wa_orders` y `wa_bot_chats` se identifican por teléfono, no por cliente: no quedan referencias colgadas y no se tocan (una conversación en curso sigue).
- Migración nueva `supabase/customers-delete.sql` (+ `customers-delete-rollback.sql`), después de `customers-admin.sql` y antes de publicar la app. Con la app nueva y sin la migración, los botones de eliminar muestran el error genérico (no se borra nada). Reversa: quita las funciones y restaura los triggers originales; los clientes ya eliminados no se recuperan.
- Resultados: tsc limpio, design QA sin bloqueantes, check-compat 0 problemas; base 66/66; bot 6/6; pantallas 7/7; ventas 24/24 (en una de tres corridas completas falló una vez «listo, regresar un paso», un aviso de 2 s; solo y en la corrida siguiente pasa).
- Pruebas: base `tests/db/customers.test.mjs` (permisos, otro negocio, cajero, pedidos idénticos, cliente que regresa, venta con id viejo); pantalla `tests/sales/customers.mjs` (eliminar dirección y cliente en escritorio y teléfono, cancelar no borra, pedidos iguales).

## Sin probar
- Safari 12 / iPad físico (solo `check-compat` estático); bot real con IA y WhatsApp reales; «Aceptar» pedido del bot desde el POS (ruta sin cambios, la orden se simuló con los mismos campos).

# A. Punto de venta en una sola pantalla y diseño para todo el sistema (sexto encargo)

Rama `hardening/candidato-local`. **Sin push, despliegue ni producción.** Sustituye a la quinta entrega (Vender · Pedidos ·
Caja en pestañas). Las partes B y C describen entregas anteriores.

## Veredicto
Funciona en local con datos ficticios. **No está listo para producción** hasta: aplicar `supabase/order-edits.sql` y
`supabase/order-steps.sql` antes de publicar el código, probar en el iPad físico y que apruebes los cambios de reglas.

## Qué quedó
- Una pantalla: pedidos | carta | cuenta. Tablet vertical: pedidos arriba. Teléfono: Vender / Pedidos.
- Carta en lista; tocar un producto agrega 1 «con todo» y despliega sus unidades; «Cambiar una» abre el editor ahí mismo (séptimo encargo).
- «Caja» y «Menú» con texto en la barra. Caja: turno, entradas y salidas, «Arqueo y cerrar turno», con «‹ Vender».
- Un color por significado, letra del equipo, controles de 48 px, en todo el sistema desde los tokens.
- Guía `gastroos-apple-design` actualizada: es la norma para lo que se haga después.

## Cómo verlo (demo Burger Club)
```
node tests/sales/local.mjs demo    # borra SOLO la base local y la siembra
node tests/sales/local.mjs         # http://127.0.0.1:3200
```
Dueño `owner@demo.test`, cajero `cajero@demo.test` (turno ya abierto), contraseña `Demo1234!`. Menú en línea: `/m/burgerclub`.
**Los ingredientes para quitar (cebolla, tomate, lechuga, chile, mayonesa, catsup, mostaza) son supuestos: confírmalos.**
En el sistema real se configuran en WhatsApp → Bot conversacional.

Pruebas: `node tests/sales/local.mjs datos`, servir, y `NODE_PATH=<playwright-core>/node_modules node tests/sales/flows.mjs`.
Capturas de todas las pantallas: `node tests/sales/pantallas.mjs` (con la demo).

## Funciones (criterio de aceptación)
«Flujo» = `tests/sales/flows.mjs`; «base» = `tests/db`.

| Función | Estado | Prueba |
|---|---|---|
| Cliente: búsqueda por teléfono y primeras letras, alta automática, sin tapar renglones | Aprobada | Flujo |
| Teléfono mal escrito / repetido | Aprobada | Flujo |
| Nota y extras por producto | Aprobada | Flujo, unitaria |
| Llevar / Domicilio (y Aquí solo si el negocio lo usa); domicilio pide dirección | Aprobada (domicilio por flujo; negocio sin «Aquí» visto en captura) | Flujo, capturas |
| Descuento con motivo y permiso | Aprobada | Flujo, base |
| Efectivo con cambio, tarjeta, transferencia | Aprobada | Flujo |
| Pago dividido / parcial | Aprobada | Flujo |
| Cobrar después | Aprobada | Flujo |
| Cobrar sin turno: lo abre y regresa al mismo cobro | Aprobada | Flujo |
| Modificar pedido abierto o pagado (agregar, quitar, cambiar, nota) | Aprobada | Flujo, base, unitaria |
| Sube el total: cobra solo la diferencia | Aprobada | Flujo, base |
| Baja: «Devuelve $X», mismo medio o efectivo, caja cuadrada, sin duplicar | Aprobada | Flujo, base |
| Sin permiso: mensaje claro, no cambia nada | Aprobada | Flujo, base |
| Lo ya pedido conserva su precio; descuento % se recalcula | Aprobada | Flujo, base, unitaria |
| Quitar ya preparado = merma; sin preparar devuelve inventario; motivo y autor | Aprobada | Base |
| Listo recibe algo nuevo: vuelve a Por preparar | Aprobada | Flujo |
| Cambios en la comanda de cocina (Nuevo / Ya no) | Aprobada | Flujo |
| Modificar un entregado del turno desde Historial | Aprobada | Flujo |
| Dos equipos sobre el mismo pedido: avisa y no pisa | Aprobada | Flujo, base |
| Cancelar con motivo: devolver o conservar (con permiso) | Aprobada | Flujo, base |
| Listo / Ya salió / Cobrar / Entregar, sin avisos con «Deshacer» | Aprobada (el envío al tocar «Ya salió» es externo, sin probar) | Flujo |
| Regresar un paso: listo, entregado y «Ver entregados» | Aprobada; regresar «ya salió» **sin prueba propia** | Flujo, base |
| Agregar de un toque; «−»; quitar ingredientes, extras y nota por unidad, sin ventana | Aprobada | Flujo, unitaria |
| Cambiar una unidad de un pedido pagado desde la cuenta (cobra la diferencia, «Volver a poner») | Aprobada | Flujo |
| Botones «Caja» y «Menú» con texto; «‹ Vender» regresa sin perder el borrador | Aprobada | Flujo, capturas |
| Navegación por rol (cajero: Vender, Pedidos, Caja, Historial, Cocina) | Aprobada en captura | Capturas |
| El pedido a medias sobrevive ir a Caja, modificar otro, recargar y sin red | Aprobada | Flujo |
| Cambiar un pedido sin internet y subirlo después | Aprobada (agregar) | Flujo |
| Devolver dinero sin internet | **Sin probar** | — |
| Producto desactivado (agotado): sale de la carta y del pedido a medias | Aprobada (antes se seguía ofreciendo) | Flujo |
| Pedido de WhatsApp a media venta, sin tapar ni borrar | Aprobada | Flujo |
| Cierre de turno: pendientes con enlace y regreso al arqueo | Aprobada | Flujo |
| Falla la impresora: la venta no se pierde | Aprobada (navegador) | Flujo |
| Reimprimir ticket completo | Aprobada (navegador) | Flujo |
| Reimprimir solo los cambios en papel | **Pendiente**: no hay comanda impresa y requiere tocar el contrato de impresión | — |
| Impresora física / agente de impresión | **Sin probar** (contrato sin cambios) | — |
| Dictado | El botón sigue en la carta (no aparece al modificar); **sin probar** (servicio externo) | — |
| Avisos y envíos por WhatsApp desde «Más» | Presentes; **sin probar** (externo) | — |
| Sucursales | Sin cambios de reglas; **sin recorrido propio** en la interfaz nueva | Base |
| Gastos, consumo del personal, arqueo | Pantalla de Caja sin cambios de reglas; solo pendientes del cierre probados; arqueo completo sin recorrido automático | Flujo |
| Costo de envío y propina | No existen en el sistema; no se agregaron | — |
| Comisión de tarjeta | Se calcula sobre los pagos; la devolución negativa la reduce. **Sin prueba propia** | — |
| Enviar el ticket por WhatsApp | **No existe**: la API solo manda resumen, avisos y pregunta de cambio | — |

## Fuentes: qué es evidencia y qué es criterio
| Decisión | Apoyo |
|---|---|
| Botones según el hábito; «Cancelar pedido» distinto de «Salir»; estructura simple | Evidencia: estudio de kioscos ([AHFE](https://openaccess-api.cms-conferences.org/articles/download/978-1-958651-86-5_31)). Es de autoservicio, no de cajeros |
| Lista en teléfono | Práctica de un producto comercial ([Loyverse](https://help.loyverse.com/help/home-sale-screen-layouts)); usan cuadrícula en tablet, aquí se dejó lista por elección tuya |
| Objetivos de 48 px con 8 px | Guía de plataforma ([Android](https://support.google.com/accessibility/android/answer/7101858)) |
| Color siempre con palabra; contrastes 4.5:1 y 3:1 | Norma ([WCAG 1.4.1](https://www.w3.org/WAI/WCAG21/Understanding/use-of-color.html), [1.4.11](https://www.w3.org/WAI/WCAG21/Understanding/non-text-contrast)) |
| Color por tiempo de espera | Práctica de pantallas de cocina ([ejemplo](https://merchanthelp.bankofamerica.com/Kitchen-Display-Order-Management)) |
| Qué significa cada color, «tarde» desde 15 min, letra del equipo, radios cortos | **Criterio y preferencia tuya**, no evidencia |

No se midió con cajeros reales si es más rápido o con menos errores.

## Cambios de reglas que debes aprobar
- Regresar un entregado a «listo» (nueva función `pos_reopen_order`): dueño, administrador o cajero, solo en el turno abierto, queda en bitácora, no toca dinero ni inventario.
- Una devolución es un pago negativo ligado al pedido; no cancela la orden.
- Cajero sin permiso de reembolso o cancelación no puede devolver ni cancelar.
- Se corrigió un error previo: al anular un pago el efectivo esperado quedaba corto por ese importe.
- Los productos desactivados ya no se ofrecen en el Punto de venta.

## Resultados (con el editor en línea, 2026-12-17)
tsc sin errores · QA de diseño sin bloqueantes · Safari 12: 0 problemas (108 JS, 9 CSS) · unitarias en verde (venta 14/14) ·
base 57/57 · recorridos 24/24 · lint de ventas: 1 error que ya venía de antes (`TicketPreview`).

## Ticket y WhatsApp
El formato de notas y nombres de línea no cambió: `composeNotes` es idéntico al de `origin/main` («+ Tocino · nota»),
y «Sin cebolla» se escribe en las notas como en la sexta entrega. No se tocó `lib/print`, `lib/whatsapp`, `api/print*`,
`api/whatsapp`, `services/` ni `TicketPreview` en este cambio.
**Ojo:** esta rama sí difiere de producción en `WaOrderInbox.tsx` (reconexión en tiempo real con sesión) y en
`api/public/menu/order` (cómo se obtiene la IP para el límite de envíos), de la fase de endurecimiento. No cambian
los mensajes ni lo que se imprime. Si quieres la bandeja exactamente como hoy, hay que revertirlos antes de publicar.

## Ventas sin internet pendientes al publicar (`tests/db/prod-outbox.mjs`)
Se ejecutó el código de subida de `origin/main`, sin cambios, contra la base local con `hardening`, `food-truck`,
`order-edits` y `order-steps`. **Respuesta: la venta normal sí sube; no en todos los casos.**

Sube bien: apertura de turno, 50 ventas cobradas (mostrador y cocina), reenvíos, pedido sin cobrar → agregar → cobrar →
finalizar, agregar a una cuenta pagada, precio cambiado hace menos de 48 h, producto desactivado, venta con descuento
con permiso, entradas de efectivo y corte.

| Caso que falla | Por qué | Qué queda | Qué hacer |
|---|---|---|---|
| Venta con descuento de un cajero | Regla nueva en la base: descuento solo dueño/administrador; la app publicada se lo dejaba poner al cajero | Nada; queda pendiente en el equipo | **Antes de publicar:** Negocio → Permisos del cajero → «Aplicar descuentos» (o el dato `permission_overrides`) si los cajeros descuentan |
| Precio de un producto subió (antes de migrar, o hace más de 48 h) y la venta trae el anterior | Regla nueva: precio menor solo 48 h después del cambio, y al migrar no hay fecha de cambio | Con la app publicada: orden con cobro y **sin productos**; la venta queda pendiente | Sincronizar todos los equipos antes de migrar. Si ya pasó: poner `price_changed_at = now()` en esos productos y «Reintentar» (probado) |
| Venta que llega con su turno ya cerrado | Regla que **ya existe** en producción | Orden sin cobro, pendiente | Cerrar turno solo con todo sincronizado |
| Agregar teléfono a un pedido cuyo nombre ya era cliente sin teléfono | Error **previo** en `customers.sql` (la fusión de clientes toca la misma fila): pasa hoy en producción, con o sin internet | El teléfono no se guarda | Corregir la función en un cambio aparte (no se tocó el esquema) |

La app de esta rama subiendo esas mismas operaciones antiguas (equipos que se actualizan con ventas pendientes) da los
mismos casos, con una mejora: en el de precio no queda nada a medias, porque la venta entra en una sola transacción.
No se probó en un iPad real ni con la cola guardada en IndexedDB de un equipo; se probó el código de subida.
Recomendación: antes de migrar, que cada equipo muestre «sin ventas pendientes».

## Incompleto o sin probar
- Sin iPad, teléfono ni impresora físicos; Safari 12 solo por análisis de la compilación.
- El menú público `/m/<slug>` conserva su diseño propio (naranja); no usa los colores del sistema.
- Las pantallas de administración de la plataforma, acceso, registro y bloqueo de cuenta toman los colores y la letra
  nuevos, pero no se capturaron en esta entrega.
- «Borrar» vacía los productos, pero conserva nombre, teléfono y dirección escritos.
- Un producto sin ingredientes ni extras no despliega nada en la carta; su nota se escribe tocando el renglón en la cuenta.
- `tests/e2e`, `tests/visual` y `tests/perf` apuntan a interfaces anteriores: no se actualizaron ni ejecutaron.
- Sin medición de rendimiento ni imagen Docker de la app.

## Migraciones
1. `supabase/order-edits.sql` (reversa `order-edits-rollback.sql`; las devoluciones registradas quedan como pagos negativos).
2. `supabase/order-steps.sql` (reversa `order-steps-rollback.sql`).

## Capturas clave
`docs/entrega-capturas/ventas/`.

---

# C. (reemplazada por A) Modo «Food truck · Una persona»

## Veredicto
Funciona de punta a punta en local con datos ficticios. **No está listo para producción** hasta cerrar los bloqueos de abajo.

### Bloqueos críticos
1. **Migrar antes de desplegar:** `supabase/hardening.sql` y después `supabase/food-truck.sql`. La app nueva no funciona sin ellas. Ninguna se ha ensayado sobre una copia de la base real.
2. **Sin probar en iPad físico** (mini 2, iOS 12), ni con impresoras o WhatsApp reales. Lo de tamaños, zoom y teclado abierto es emulación en Edge.

## Cómo probar el turno completo en local
Con Docker encendido, en la carpeta del proyecto:

```bash
node tests/truck/local.mjs datos   # borra SOLO la base local gastro-cand y siembra datos ficticios
node tests/truck/local.mjs         # compila y abre http://127.0.0.1:3200
```

1. Entra con `cajero@demo.test` / `Demo1234!`, toca **Food truck** en el menú y **Usar este modo**.
2. Hay un turno abierto con fondo de $500 y cuatro pedidos: 41 Luna (listo, pagado), 42 Memo (listo, debe $95), 43 Dani (preparando, pagado) y 44 Luis (en espera).
3. Toma el pedido de Sofía (Doble queso sin cebolla, papas y dos refrescos: $226), cobra con $300, adelántala y deshaz, cobra y entrega a Memo, marca listo a Dani y cierra desde **Caja**.
4. Para salir del modo: **Más → Salir del modo Food truck**.

El escenario ya trae el permiso «Preparar pedidos» activado para el cajero.

## Qué cambia
- **Activar:** por persona, negocio y sucursal, guardado en el equipo. No toca ventas, turnos, permisos ni la configuración de cocina. El modo restaurante y mostrador sigue igual.
- **Mi fila:** Listos, Preparando, En espera y Entregados sin cobrar. Número corto, nombre, minutos, saldo o «Pagado». Tablet: lista y comanda; teléfono: lista y detalle. Con la fila vacía se abre la carta.
- **Venta:** carta a un toque, nombre opcional a la vista, Llevar por omisión, «Cobrar» o «Guardar por cobrar». El borrador sobrevive a consultar la fila y a recargar.
- **Cobro:** efectivo con teclado, «Exacto», faltante y cambio; tarjeta y transferencia solo con confirmación de quien cobra. Se guarda lo recibido y la referencia.
- **Preparación y pago separados:** cobrar no marca listo; marcar listo no borra el saldo.
- **Reordenar:** Adelantar/Bajar con Deshacer; si la fila cambió en otro equipo, no se pisa.
- **Corte:** muestra por entregar, por cobrar y por subir; no cierra pedidos solo. No deja retirar más efectivo del que hay ni dejar más fondo que lo contado.
- **Diseño (todo el sistema):** letra Atkinson Hyperlegible Next y Archivo para cifras, autoalojadas (licencia OFL, copiadas a `src/styles/fonts`, no son dependencia de npm); radios cortos, menos sombras, sin rótulos espaciados. Paleta verde solo en el modo Food truck. El ticket impreso no cambia. Norma escrita en la skill y en `docs/apple-design-system/`.

### Defectos de la revisión visual corregidos
| Defecto | Estado | Cómo se comprobó |
|---|---|---|
| Órdenes decía «Sin pagos registrados» | Corregido | Recorrido automático |
| «En curso» contaba lo entregado | Corregido | Recorrido automático |
| Menú público encimado en pantalla ancha | Corregido | Captura a 1440 |
| «Imprimir ticket» recortado en teléfono | Corregido (botones apilados) | Sin captura específica |
| Aviso de WhatsApp sobre el buscador | Corregido (franja propia) | Sin captura con aviso real |
| Auditoría mostraba identificadores | Corregido | Captura |
| Admin: «[object Object]» y «Sin suscripción activa» | Corregido (el segundo, en la migración) | Captura |
| Sueldo mayor que la caja | Corregido en base y pantalla | Prueba de base |
| Categorías y pestañas cortadas | Corregido (pasan a otra línea) | Captura parcial |

## Pasos por tarea
| Tarea | Toques |
|---|---|
| Venta de un producto en efectivo exacto, desde la carta | 3 (igual que el punto de venta) |
| Empezar o marcar listo desde la fila | 1 |
| Entregar un pedido listo y pagado | 1 |
| Cobrar y entregar uno listo con saldo | 3 desde la fila (Cobrar, confirmar, entregar) |
| Adelantar un pendiente | 2 (Reordenar, Adelantar) |

No se midieron tiempos con personas.

## Resultados
| Comprobación | Resultado |
|---|---|
| Recorridos del modo (`tests/truck/flows.mjs`) | 11 de 11 |
| Base de datos (`tests/db`, incluye el corte de $3,018 → esperado $2,112, faltan $12, se retiran $1,600) | 41 de 41 |
| Punto de venta anterior (`tests/e2e/flows.cjs`) | 13 de 13 |
| Empleado desactivado (`tests/e2e/disabled.cjs`) | 7 de 7 |
| Unitarias (dinero, fila, teclado, voz, ticket, horarios) | 12 de 12 |
| Agente de impresión (simulado) | 39 de 39 |
| `tsc` | Sin errores |
| Lint de `src` | 22 problemas, 7 errores (igual que antes de este encargo) |
| QA de diseño `--strict` | Sin bloqueantes |
| Build y compatibilidad Safari 12 (análisis estático) | 0 problemas |
| Imagen Docker local | `/login`, `/sw.js`, `precache.json` 200; sin `.env`; se borró después |
| Reversa y reaplicación de `food-truck.sql` | Mismos conteos e importes; con la reversa pasan 31 pruebas de la app anterior |
| Disposición en 360×800, 390×844, 768×1024, 1024×704, 1024×768, 1440×900 | Sin desplazamiento lateral, acción principal alcanzable, controles ≥44 px |
| Teclado abierto, zoom 200 % y nombre muy largo (emulados) | Acción principal alcanzable; el espacio queda justo con teclado abierto |

### Rendimiento (40 pedidos, 1024×704, CPU ×4, build de producción local; 3 tandas alternadas de 7)
| Medida (mediana; p25–p75) | Punto de venta | Mi fila |
|---|---|---|
| Arranque hasta ver contenido | 1 807 ms (1 743–1 865) | 1 629 ms (1 438–1 722) |
| Toque en producto | 28 ms (25–31) | 23 ms (20–30) |
| Cambio de otro equipo visible | no medido aquí | 856 ms (848–1 357) |

Se midió antes de los últimos ajustes de estilo.

### Capturas
`docs/entrega-capturas/food-truck/antes` (versión anterior, punto de venta) y `despues` (Mi fila), con la misma semilla, en los seis tamaños. Se regeneran con `tests/truck/screens.cjs`.

## Lo que queda incompleto o sin probar
- «Verificar pago» no es un botón: el pedido avisa que hay un cobro sin guardar, bloquea cobrar y cancelar, y se revisa en «sin subir».
- Sin probar en el modo Food truck: cambio de sucursal, desactivación del empleado (probada en el punto de venta) y reintento 48 h después de cambiar un precio. En ese último caso la base puede rechazar la venta; queda en «sin subir», no se borra.
- La lista de clientes sugeridos puede tapar renglones mientras se escribe el nombre.
- El permiso «Preparar pedidos» lo hace cumplir la pantalla; la base ya permitía al cajero cambiar el estado.
- El número para llamar puede repetirse entre dos equipos sin internet; se distingue con el folio.

## Decisiones tuyas pendientes
1. Activar «Preparar pedidos» a quien atiende solo (Negocio → Permisos del cajero). Sin eso puede vender y cobrar, pero no marcar preparación.
2. La nueva letra y geometría aplican a todo el sistema, no solo al food truck.
3. Los topes de caja aplican también al punto de venta actual: un cierre que antes se aceptaba con fondo mayor que lo contado ahora se rechaza.

## Migración y recuperación
1. Respaldo completo probado.
2. `psql -v ON_ERROR_STOP=1 -f supabase/hardening.sql` y luego `-f supabase/food-truck.sql` (repetible; solo agrega columnas opcionales y reglas; la app anterior sigue funcionando).
3. Desplegar la app.
4. Para volver atrás: primero la app anterior; después, solo si hace falta, `-f supabase/food-truck-rollback.sql` (conserva columnas y datos). Si se reaplica `hardening.sql`, hay que reaplicar `food-truck.sql`.

## Validaciones físicas pendientes
iPad mini 2 y tablet del puesto (tacto, teclado, una mano, sol), impresora y agente de impresión, terminal bancaria, WhatsApp real, corte de red real y dos equipos a la vez en el puesto.

---

# B. Endurecimiento y rediseño anterior

### Veredicto

**Candidato local, todavía no listo para producción.** Los hallazgos críticos R1 y R2 quedan cerrados y probados en el entorno local. Faltan pruebas que solo se pueden hacer con acceso real (servidor, base de producción, iPad, impresoras) y hay decisiones de negocio pendientes (sección 8).

**Importante:** si R1 y R2 existen en producción como en el repositorio, hoy siguen abiertos. Conviene aplicar la migración pronto.

Se modificaron autenticación, RLS, RPC, esquema, estados de orden, inventario y pagos (zonas protegidas por `CLAUDE.md`); el encargo lo autoriza.

### 1. Qué cambia para quien usa el sistema

### Venta y operación (rediseño de esta segunda vuelta)

- **Venta rápida en 3 toques** (producto → Cobrar → Confirmar). En efectivo, dejar la cantidad vacía significa «pago exacto». Antes eran 4 toques; en teléfono, 5.
- **Teléfono:** barra fija con «Ver orden» y «Cobrar $total».
- **Carrito:** el tipo de servicio (Aquí, Llevar, Domicilio) se elige en la orden, no en el cobro. Los datos del cliente se despliegan al tocarlos.
- **Cuentas:** vista propia con buscador y filtros (Todas, Por cobrar, Listas, Domicilio). Cada tarjeta dice cuánto falta cobrar.
- **Cocina:** columnas Nuevas, Preparando y Listas; en teléfono, tres pestañas.
- **Caja:** botón «Vender», motivos frecuentes para entradas y salidas, y fondos frecuentes al abrir turno.
- **Entrada:** el cajero abre en el Punto de venta, cocina en Cocina e inventario en Inventario.

**Contrapartida:** entre 769 y 1499 px de ancho (tabletas y laptops chicas) las cuentas abiertas **ya no están siempre a la vista**; se abren con un toque en «Órdenes abiertas (n)». Desde 1500 px siguen visibles.

No se reordenó el menú lateral.

### Reglas (primera vuelta)

- Cobrar antes de preparar ya no quita la comanda de Cocina.
- Una cuenta entregada sin cobrar sigue visible; una venta cobrada no vuelve a ofrecer «Cobrar».
- Agregar productos regresa la comanda a Cocina, marcada «Nuevo» y con aviso sonoro.
- Cancelar y descontar respetan permisos.
- Un empleado desactivado pierde todo acceso y ve el motivo. Se le puede reactivar.

### Cambios de comportamiento que necesitan tu aprobación

1. **El dueño ya no puede cambiar de plan por sí mismo.** `change_business_plan` solo la acepta un administrador de la plataforma. La pantalla de planes ya dirigía a WhatsApp. La reversa restaura la función anterior.
2. Efectivo vacío = pago exacto (antes obligaba a capturar la cantidad).
3. Al mandar a cocina, el cajero se queda en el catálogo con un aviso.
4. Cada rol abre en su pantalla de trabajo.
5. Los cajeros de **negocios nuevos** no pueden descontar hasta que el dueño lo permita.
6. «Desactivar» sustituye a eliminar en Equipo.
7. La copia de sesión para el iPad caduca tras 14 días sin usarse: habrá que volver a entrar.
8. Los límites de intentos (acceso por teléfono y pedidos del menú) se guardan en la base y toman la última IP de `x-forwarded-for`. **Verificar que el proxy de producción la ponga**; si hay dos proxies, todos los clientes compartirían el mismo límite.

### 2. Cambios por fase

| Fase | Resultado | Archivos principales |
|---|---|---|
| 1. Línea base | Hecha | `docker/local/*`, `tests/db/*` |
| 2. Seguridad y reglas | Hecha, salvo lo de la sección 7 | `supabase/hardening.sql` y reversa, `src/lib/offline/*`, `src/lib/auth/*`, `src/lib/rate-limit.ts` |
| 3. Experiencia y navegación | Hecha en local; falta validarla con personal real y en iPad | `dashboard/pos/*`, `dashboard/kitchen`, `dashboard/cash`, `styles/modules/commerce.css` |
| 4. Rendimiento y arquitectura | Hecha; resultados en la sección 4 | `useOpenOrders.ts`, `live-orders.ts`, Cocina |
| 5. Validación | Hecha en local | `tests/e2e/*`, `tests/visual/screens.cjs` |

**POS dividido:** `page.tsx` pasó de 2 382 líneas a 76; la interfaz está en paneles (catálogo, orden, cuentas, cobro, venta completada) y la lógica en hooks. `usePosController.ts` (unas 1 000 líneas) sigue siendo grande y conviene partirlo después.

### Sincronización sin conexión

- Los cambios pendientes que la cuenta actual no puede subir (sin sesión, desactivada o de otro negocio) **quedan pendientes**, no fallidos ni borrados.
- Probado en navegador: venta sin internet → desactivan al empleado → reconecta (no sube, sigue guardada) → entra otro cajero en el mismo equipo → sube **una sola vez** con su pago.
- Esa venta queda en el turno de caja de quien la hizo: hay que cerrar ese turno.
- Si nadie más entra en ese equipo, la venta se queda ahí. No borrar datos del navegador.

### Decisiones de arquitectura

- Las reglas se hacen cumplir en la base, no solo en la interfaz.
- Pago y preparación son cosas distintas: `paid_total` e `is_paid` las calcula la base.
- La venta se crea con una RPC atómica e idempotente (`pos_create_order`).
- En vivo, POS y Cocina descargan **solo las órdenes que cambiaron**; al reconectar comparan `id` y `updated_at`.
- La migración admite las ventas directas de la app anterior.
- No se usó Rust: no se midió nada que lo justifique.

### 3. Hallazgos originales

«BD» = `tests/db`; «E2E» = `tests/e2e`. Los identificadores son los de `GASTROOS_PROJECT_DISCOVERY.md`.

| Id | Hallazgo | Estado | Evidencia |
|---|---|---|---|
| R1 | Alta propia en cualquier negocio | Corregido | BD R1 |
| R2 | `folio_sequences` abierta | Corregido | BD R2 |
| R3 | Cualquier miembro edita negocio, precios, órdenes y pagos | Corregido | BD R3 |
| R4 | Cancelar y descontar sin permiso | Corregido | BD R4, E2E sin permiso |
| R5 | La base acepta precios y totales del dispositivo | Corregido (con la tolerancia de 48 h) | BD R5 |
| R6 | Sesión copiada en `localStorage` | **Parcial:** caduca a los 14 días sin uso y hay cabeceras básicas; sigue siendo legible por scripts de la página | Revisión de código |
| R7 | Límites de intentos en memoria | Corregido: en la base (memoria solo de respaldo) | BD límites |
| F1 | Cuenta entregada sin cobrar desaparece | Corregido | BD F1, E2E |
| F2 | Cobrar quita la comanda de Cocina | Corregido | BD F2, E2E |
| F3 | Venta cobrada ofrece «Cobrar» | Corregido | E2E venta directa |
| F4 | «Cobrar» descarta productos sin enviar | Corregido | E2E |
| F5 | Lo agregado tras el primer pago no descuenta inventario | Corregido | BD F5 |
| F6 | Anular un pago cancela toda la orden | Corregido | BD F6 |
| F7 | «Día» distinto para el tope de ventas | Corregido: base y app usan el día de México (UTC−6) | Revisión de código |
| F8 | La venta se guarda a medias | Corregido | BD F8, E2E sin internet |
| F9 | Gana la última escritura | **Parcial:** una cancelada no revive y Cocina avanza solo desde el estado esperado; no hay control de versión general | BD F9 |
| Nuevo | Empleado desactivado conservaba acceso | Corregido | `disabled.test.mjs`, `disabled.cjs` |
| Nuevo | El dueño podía subirse de plan sin pagar | Corregido (ver cambio 1) | `plans.test.mjs` |

### 4. Resultados

| Comprobación | Resultado |
|---|---|
| BD sobre el esquema de `main` (línea base, primera vuelta) | 5 de 24 pasan, 19 fallan |
| BD con la migración, base recién creada | **36 de 36** |
| E2E `flows.cjs` | **13 de 13** (incluye venta en 3 toques y venta sin internet) |
| E2E `disabled.cjs` | **7 de 7** (incluye la venta sin internet de un desactivado) |
| Reversa y reaplicación sobre datos; aplicar dos veces | Conteos iguales, 0 saldos descuadrados |
| `tsc --noEmit` | Sin errores |
| Lint de `src` | 22 problemas (7 errores). Línea base: 24 (7 errores) |
| QA de diseño `--strict` | Sin bloqueantes |
| Unitarias (`il`, `schedule`, `voice`, `ticket`) | Pasan |
| `services/print-agent` | 39 de 39 |
| Build y compatibilidad Safari 12 | 0 problemas (análisis estático; no probado en iPad) |
| Imagen Docker construida y arrancada en local | `/login`, `/sw.js` y `/_next/static/precache.json` responden 200; sin archivos `.env` |

### Rendimiento

Misma máquina, datos y build de producción; CPU 4 veces más lenta, 1024×704, 40 órdenes abiertas. 3 corridas alternadas de cada versión (base resembrada en cada una, 7 repeticiones por corrida); se reporta la mediana de las 3.

| Medida | `main` | Candidato | Lectura |
|---|---|---|---|
| Datos por cambio en vivo, POS | 35.4 KB | **0.9 KB** | Mejora clara |
| Datos por cambio en vivo, Cocina | 69.5 KB | **1.8 KB** | Mejora clara |
| Cambio en vivo visible, Cocina | 833 ms | **681 ms** | Mejora probable (rangos 795–906 y 557–762) |
| Cambio en vivo visible, POS | 911 ms | 910 ms | Igual |
| Carga de Cocina | 1 654 ms | 1 525 ms | Algo mejor |
| Carga del POS | 1 967 ms | 2 012 ms | Sin mejora (varía de 1 581 a 2 149 ms) |
| Toque en producto | 12 ms | 14 ms | Igual |
| Peticiones de datos al cargar, POS / Cocina | 15 / 2 | 17 / 3 | **Empeora:** comprobación de acceso y de cambios al reconectar |
| Datos al cargar, POS / Cocina | 76 / 83 KB | 81 / 83 KB | POS +5 KB |

El cuello de botella medido era descargar todas las órdenes abiertas en cada cambio; ahora el consumo en vivo no crece con el número de cuentas. **La carga inicial del POS no mejoró.** El peso de JavaScript no se reporta: la medición no resultó confiable.

### Capturas (datos ficticios, `docs/entrega-capturas/`)

`antes/` es `main` 55d96b2 y `despues/` el candidato, en 390×844, 768×1024, 1024×704 y 1366×768. Se regeneran con `tests/visual/screens.cjs`. Sin desbordamiento horizontal.

### 5. Migración

**Archivo:** `supabase/hardening.sql`, después de todas las anteriores. Es una sola transacción y se puede repetir. El orden completo está en `BASE_SQL` de `docker/local/env.mjs`.

### Antes de aplicar

1. Respaldo completo (`pg_dump -Fc`) y, aparte, `pg_dump --schema-only`. Probar que el respaldo restaura en otra base.
2. Confirmar que las 22 migraciones anteriores están aplicadas y comparar políticas y permisos reales con el repositorio.
3. **Ensayar sobre una copia de la base real.** Aquí solo se probó con datos ficticios.
4. Aplicar fuera de horario: agrega columnas calculadas a `orders`, lo que reescribe y bloquea la tabla.
5. Anotar conteos de órdenes, pagos e inventario para compararlos después.

### Aplicar

```bash
psql -v ON_ERROR_STOP=1 -f supabase/hardening.sql
```

Usar el mismo rol con el que se aplicaron las anteriores. Después: comparar los conteos y verificar que no haya órdenes cuyo `paid_total` difiera de la suma de sus pagos vigentes.

### Restaurar

Si la migración falla, la transacción no deja cambios. Si falla algo después, ver la sección 6.

### 6. Despliegue y reversión (propuesta, sin probar en el servidor)

`main` se despliega solo. **No fusionar la rama antes de migrar.**

1. Cumplir los pasos de «Antes de aplicar».
2. Aplicar `hardening.sql`. La app actual sigue registrando ventas directas (10 de 10 en la prueba). Aun así, hacer el siguiente paso enseguida: con la app anterior, algunas acciones que la base ahora rechaza fallarán.
3. Fusionar a `main` y dejar que Dokploy construya.
4. Verificar en producción:
   - `/login`, `/sw.js` y `precache.json` responden.
   - Una venta de prueba cobrada llega a Cocina y se actualiza en vivo en dos dispositivos.
   - Un pedido de WhatsApp y del menú web entra al POS.
   - La impresión funciona.
   - Un cajero sin permiso no ve cancelar ni descuento.
   - Un usuario desactivado ve el aviso.
5. Confirmar que los iPad cargaron la versión nueva (una pantalla abierta puede seguir con la anterior).

### Variables (solo nombres)

- **De construcción:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- **De ejecución:** `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_BOT_URL`, `WHATSAPP_BOT_API_KEY`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BOT_MODEL`, `OPENAI_TRANSCRIBE_MODEL`, `WHISPER_URL`, `WHISPER_TOKEN`, `CHATBOT_INBOUND_URL`, `WA_WORKER`, `PORT`.

No se agregó ninguna variable nueva.

### Reversión

1. **Primero la app:** volver al despliegue anterior en Dokploy. La app nueva no funciona sin la migración.
2. **Después, solo si hace falta, la base:** `psql -v ON_ERROR_STOP=1 -f supabase/hardening-rollback.sql`.

Advertencias:

- La reversa **reabre R1, R2 y los demás huecos**.
- Borra las columnas calculadas. Se reconstruyen al reaplicar; no se pierden ventas.
- Los usuarios desactivados siguen marcados, pero vuelven a poder leer por API.
- Se probó contra el esquema del repositorio. Si producción difiere, usar el `--schema-only` guardado.
- Restaurar el respaldo completo **pierde las ventas hechas después de él**. Es el último recurso.
- Las ventas guardadas sin conexión en un dispositivo no deben borrarse: subirlas antes de desplegar o revertir.

### 7. Riesgos que quedan

- **F9:** no hay control de versión general; dos personas que editen los datos de la misma cuenta a la vez se pisan.
- **R6** parcial (sección 3).
- Una venta hecha sin internet que se suba más de 48 h después de cambiar un precio puede rechazarse si quedó por debajo de la carta.
- No se probó carga con muchos usuarios simultáneos ni en un iPad real.
- El acceso sin conexión de un usuario desactivado dura hasta que el dispositivo vuelve a conectarse.
- `rate_limit_hits` se depura al usarse; conviene vigilar su tamaño.

### Criterios para aprobar producción

- Migración ensayada sobre una copia real, sin descuadres.
- Las comprobaciones de la sección 8 hechas.
- Respaldo restaurado al menos una vez.
- Verificación del paso 4 completa.

### 8. Requiere tu aprobación o acceso real

1. Aprobar fusión, migración en producción y horario.
2. Aprobar los cambios de comportamiento de la sección 1, incluido el de planes.
3. Que un cajero y alguien de cocina prueben el flujo nuevo.
4. Revisar en Hostinger/Dokploy: variables, proxy, recursos, respaldos.
5. Comparar la base de producción con el repositorio.
6. Probar en iPad mini 2 (iOS 12) y los demás dispositivos.
7. Probar impresoras y agente de impresión.
8. Probar WhatsApp real y el inicio de sesión con Google.

### Entorno local

Ver `GASTROOS_AVANCE.md`. Usa el proyecto Docker `gastro-cand`, solo en `127.0.0.1`, con datos ficticios.
