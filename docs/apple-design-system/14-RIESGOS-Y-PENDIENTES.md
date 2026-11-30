# 14 · Riesgos y pendientes

## Hallazgos de seguridad y datos
Estado al 30-nov-2026 (autorizados por el usuario):
- **S1 resuelto**: `/api/test-inventory` eliminado (404).
- **S2 resuelto**: la pantalla usa `apply_inventory_movement` (una transacción con bloqueo de fila).
  Prueba local: 5 entradas simultáneas de +1 → +5 exacto y 5 movimientos registrados.
- **S3 resuelto**: el ticket de corte muestra el negocio y quien cierra (sin "GastroOS Business",
  "Cajero Actual" ni "by").
- **S4 resuelto y aplicado en producción** (30-nov-2026, respaldo previo en
  `/root/backups/apply_inventory_movement-pre-S4-*.sql`). Además de exigir que el actor sea
  `auth.uid()`, se encontró que **`anon` (sin sesión) también tenía EXECUTE** sobre la función por los
  privilegios por defecto de Supabase; se revocó. Probado en local por la API: sin sesión → permiso
  denegado; otro usuario con el UUID del dueño → rechazado; el dueño con su sesión → correcto.
  Permisos finales: `authenticated`, `service_role`, `postgres`.
- **S5 (nuevo, pendiente de autorización para producción)**: `apply_plan_limits_to_business(negocio, plan)`
  es SECURITY DEFINER, no valida quién llama y **anon y authenticated pueden ejecutarla**: cualquiera
  puede ponerle a un negocio los límites de cualquier plan (Premium sin pagar). Además
  `get_subscription_status` y `get_cash_register_summary` son ejecutables sin sesión.
  Migración `supabase/revoke-anon-execute.sql` probada en local (usuario → permiso denegado; el admin
  sigue asignando planes y aplicando límites; 15/15, corte de caja y admin 29/29).
- **Defecto adicional encontrado y corregido**: al finalizar un corte de caja, el asistente borraba el
  resumen al cerrarse, así que no aparecía "Corte realizado", no se podía imprimir el ticket y la
  pantalla seguía mostrando el turno como activo. Prueba `cash-close`: corte completo con ticket.

Detalle original:
| ID | Hallazgo | Impacto | Recomendación |
|---|---|---|---|
| S1 | `GET /api/test-inventory` sigue publicado: cualquier usuario autenticado puede invocarlo. Crea un artículo "Test Item …" en su negocio, le aplica movimientos con la RPC `apply_inventory_movement` y al final lo borra. | Endpoint de depuración expuesto en producción; si falla a mitad deja datos de prueba. | Eliminarlo o restringirlo a desarrollo / rol de plataforma. |
| S2 | La pantalla de Inventario no usa la RPC transaccional existente (`apply_inventory_movement`): actualiza `stock_current` con el valor leído y después inserta el movimiento (dos escrituras desde el cliente). | Con dos usuarios a la vez puede perderse una actualización; si falla la segunda escritura queda stock sin movimiento. | Usar `apply_inventory_movement` desde la pantalla. **Deuda técnica**; no se cambió (lógica de inventario fuera de alcance). |
| S4 | `apply_inventory_movement` (SECURITY DEFINER, ejecutable por `authenticated`) valida el rol de `p_actor_user_id`, **un parámetro que manda el cliente**, en lugar de `auth.uid()`. | Quien conozca los UUID de un artículo, su negocio y un usuario con rol ahí podría mover inventario ajeno. | Migración de una línea: rechazar si `p_actor_user_id IS DISTINCT FROM auth.uid()`. Requiere autorización (base de datos de producción). Debe aplicarse antes de usar la RPC desde la pantalla (S2). |
| S3 | Corte de caja impreso con `businessName="GastroOS Business"` y `closedBy="Cajero Actual"` fijos (TODO en `cash/page.tsx` → `CashClosingPreview`). | El ticket de corte no muestra el negocio ni la persona reales. | Pasar `businessName` del contexto y el nombre del usuario. Afecta contenido impreso: requiere autorización (contrato de impresión). |

## Funcionalidad incompleta detectada
| ID | Hallazgo | Estado en la interfaz |
|---|---|---|
| P1 | **Recetas** sin efecto: nada activa `has_recipe` y ningún proceso usa `product_recipes` para descontar stock. | Aviso honesto en la página; no se agregó un interruptor que aparentara descontar inventario. |
| P2 | **Gastos** sin pantalla de captura: Reportes los suma, pero no hay dónde registrarlos. | Estado vacío explica que aparecerán cuando existan. |
| P3 | **Reenviar invitación** sin implementación en servidor. | Antes mostraba "Invitación reenviada"; ahora informa que no está disponible. |
| P4 | Equipo: la tabla muestra el correo como nombre (no hay nombre disponible sin `auth.users`). | Sin cambio de datos. |

## Pendientes de verificación
| ID | Pendiente | Motivo |
|---|---|---|
| V1 | Prueba manual en iPad mini 2 (iOS 12) | Sin dispositivo durante esta fase; verificación estática (0 problemas) + Edge. |
| V2 | Impresión física (agente ESC/POS y navegador) | No se envía nada a impresoras; contrato intacto (archivos de impresión sin cambios). |
| V3 | WhatsApp real (vincular, enviar) | Sin servicio de bot en el entorno local; la pantalla muestra "no disponible" correctamente. |
| V4 | Realtime en local | El contenedor local de Realtime no acepta la conexión (error de WebSocket en consola solo en local); Cocina y POS usan además sondeo. |
| V5 | Lector de pantalla (VoiceOver/NVDA) | Revisión manual pendiente. |
| V6 | Asistente de cierre de caja completo con arqueo real | **Verificado en local** (`cash-close.cjs`): corte, pantalla de confirmación y ticket. Falta la impresión física. |

## Deuda técnica de interfaz
- 13 errores y 14 avisos de ESLint, todos preexistentes (base: 34 errores y 22 avisos). Principalmente `react-hooks/set-state-in-effect` y
  "variable antes de declarar" en cargas iniciales heredadas (Caja, POS, Inicio, estados de cuenta).
- ~~`admin/businesses` con marcado propio~~ **Resuelto**: migrado a `Page`/`DataTable`/`Drawer`/`Tabs`/
  `Modal`/`useToast` (0 estilos en línea, `admin.css` 1 690 → 420 líneas). Prueba `admin-flow`: 29/29.
- `globals.css` (83 KB) aún contiene el CSS del POS, Caja y Órdenes heredado, ya tokenizado.
- 4 matices `rgba()` de borde fuera de tokens (admin, impresión, 2 en globals).
- Rebase futuro sobre `main`: posibles conflictos en `pos/page.tsx` y `globals.css` (otra sesión
  trabaja en `main`). Los scripts de normalización son reejecutables.

## Riesgos del despliegue
- Publicado en `main` el 30-nov-2026 con autorización del usuario (autodeploy de Dokploy).
  Pendiente la prueba manual en el iPad y la de impresión.
- `/terms` pasa a ser pública (cambio en middleware, coincidencia exacta).
- Nuevo `cacheGroup` de webpack (`gastro-ui`): verificado en build y compatibilidad.
