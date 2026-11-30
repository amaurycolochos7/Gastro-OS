# 11 · Pruebas funcionales

## Entorno
- Supabase **local** (Docker) con datos ficticios (`*@demo.test`, contraseña de prueba), app en
  `http://localhost:3200` con el build de producción de la rama.
- Ningún mensaje, venta ni impresión se envió a producción. No hay bot de WhatsApp ni impresora en local.
- Script: `scripts/design-system/e2e/functional.cjs` (Playwright + Edge). Resultado bruto:
  `pruebas-funcionales.json`.

## Resultado: 15 / 15 correctas
| ID | Prueba | Resultado |
|---|---|---|
| F01 | POS: `/` enfoca la búsqueda, búsqueda sin acentos, alta rápida marca el mosaico | ✔ |
| F02 | POS: personalizar producto en `Modal` con nota y agregar | ✔ |
| F03 | POS: F2 abre el cobro, pago con tarjeta, pantalla "Venta completada" con folio | ✔ |
| F04 | Órdenes: el enlace "Ver orden" del POS (`?open=`) abre el detalle de esa orden y la venta aparece en el listado | ✔ |
| F05 | Inventario: entrada de 2 unidades; la existencia sube exactamente 2 | ✔ |
| F06 | Menú: crear producto, eliminarlo con confirmación del sistema, desaparece | ✔ |
| F07 | Negocio: permiso del cajero se activa y vuelve a su estado (RPC real) | ✔ |
| F08 | Auditoría: el detalle abre en panel lateral y cierra con Esc | ✔ |
| F09 | Equipo: el modal de alta pone el foco en el primer campo y cierra con Esc | ✔ |
| F10 | Caja: carga sin diálogos nativos | ✔ |
| F11 | Rol cajero: el menú no muestra Reportes y la URL directa muestra "No tienes acceso" | ✔ |
| F12 | Cocina (cuenta cocina): carga sin errores y avanza un pedido de estado | ✔ |
| F13 | Admin: "Salir" pide confirmación; Cancelar **y Esc** conservan la sesión | ✔ |
| F14 | Público: `/terms` sin sesión; `/terms/accept` redirige a login | ✔ |
| F15 | Registro a 1024×600: el botón de envío es alcanzable | ✔ |

## Defectos encontrados por las pruebas y corregidos
| Prueba | Defecto | Corrección |
|---|---|---|
| F13 | `AlertDialog` sin `cancelText` no mostraba "Cancelar" y **Esc confirmaba**: en Admin, Esc cerraba la sesión. | Si hay `onCancel` se muestra "Cancelar" (texto por defecto) y Esc cancela. |
| F04 | La prueba original abría el detalle con clic; no probaba `?open=`. | Ahora sigue el enlace real del POS. |
| F06, F09 | Selectores ambiguos y foco medido antes de tiempo (el foco llega a los ~100 ms). | Pruebas ajustadas; comportamiento correcto. |

## No probado (ver `14-RIESGOS-Y-PENDIENTES.md`)
Impresión física, WhatsApp real, cierre de caja completo con arqueo, iPad iOS 12 físico, lector de pantalla.
