# 14 · Riesgos y pendientes

## Hallazgos de seguridad y datos (documentados, NO modificados por alcance)
| ID | Hallazgo | Impacto | Recomendación |
|---|---|---|---|
| S1 | `GET /api/test-inventory` sigue publicado: cualquier usuario autenticado puede invocarlo. Crea un artículo "Test Item …" en su negocio, le aplica movimientos con la RPC `apply_inventory_movement` y al final lo borra. | Endpoint de depuración expuesto en producción; si falla a mitad deja datos de prueba. | Eliminarlo o restringirlo a desarrollo / rol de plataforma. |
| S2 | La pantalla de Inventario no usa la RPC transaccional existente (`apply_inventory_movement`): actualiza `stock_current` con el valor leído y después inserta el movimiento (dos escrituras desde el cliente). | Con dos usuarios a la vez puede perderse una actualización; si falla la segunda escritura queda stock sin movimiento. | Usar `apply_inventory_movement` desde la pantalla. **Deuda técnica**; no se cambió (lógica de inventario fuera de alcance). |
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
| V6 | Asistente de cierre de caja completo con arqueo real | Se verificó la carga de Caja; el cierre completo modifica datos de turno y no se ejecutó de punta a punta. |

## Deuda técnica de interfaz
- 15 errores y 17 avisos de ESLint, todos preexistentes (base: 34 errores y 22 avisos). Principalmente `react-hooks/set-state-in-effect` y
  "variable antes de declarar" en cargas iniciales heredadas (Caja, POS, Inicio, estados de cuenta).
- `admin/businesses/page.tsx` (1 757 líneas) se normalizó en estilos e iconos pero conserva su
  marcado propio y 28 estilos en línea; migrarlo a `DataTable`/`Modal` es el siguiente paso.
- `globals.css` (83 KB) aún contiene el CSS del POS, Caja y Órdenes heredado, ya tokenizado.
- 4 matices `rgba()` de borde fuera de tokens (admin, impresión, 2 en globals).
- Rebase futuro sobre `main`: posibles conflictos en `pos/page.tsx` y `globals.css` (otra sesión
  trabaja en `main`). Los scripts de normalización son reejecutables.

## Riesgos del despliegue
- La rama **no** se ha subido ni fusionado con `main` (sin autorización). Antes de publicar:
  rebase, build, `check-compat`, prueba en iPad y prueba de impresión.
- `/terms` pasa a ser pública (cambio en middleware, coincidencia exacta).
- Nuevo `cacheGroup` de webpack (`gastro-ui`): verificado en build y compatibilidad.
