# GastroOS — avance (para retomar)

Encargo: `C:\Users\Amaury\.claude\uploads\463d0f33-9746-43c6-80c8-b7a7fd6421c6\a3151f1e-GASTROOS_PROMPT_MAESTRO_1.md`
Contexto: `GASTROOS_PROJECT_DISCOVERY.md`. Rama: `hardening/candidato-local` (desde `main` 55d96b2).
**Prohibido:** push, merge, deploy, SSH, bases remotas. `main` autodespliega.

## Entorno local (aislado, proyecto Docker `gastro-cand`, solo 127.0.0.1)
```
node docker/local/env.mjs up        # API :56321, Postgres :56322 (secretos en docker/local/.env, ignorado)
node docker/local/env.mjs migrate   # aplica supabase/*.sql base en orden
node docker/local/seed.mjs          # 2 negocios ficticios, contraseña Demo1234!
node docker/local/env.mjs reset     # borra SOLO los volúmenes de gastro-cand
```
No tocar los contenedores `gastro-local-*` ni otros: no son de esta tarea.

## Estado
- **Fase 1.** Hecho: rama; stack local; las 22 migraciones aplican en una base limpia; datos ficticios.
  Verificado: `folio_sequences` sin RLS y `anon` con SELECT/UPDATE (R2 confirmado).
  Visto en SQL (por probar): miembros desactivados conservan acceso (`active_business_ids_for_user` no filtra estado);
  `get_subscription_status` no comprueba pertenencia.
- `tests/db/*.test.mjs` creadas. Línea base en base limpia: 24 pruebas, 5 pasan, 19 fallan (ver tests/db/linea-base.txt).
  Reproducidos: R1–R5, F1, F2, F5, F6, F8, F9.
  Ejecutar: `node --test --test-concurrency=1 tests/db/*.test.mjs` (dejan datos; para repetir limpio: reset, up, migrate, seed).
- **Fase 2 (casi completa).** `supabase/hardening.sql` + `hardening-rollback.sql` aplicados/revertidos/reaplicados en local.
  Cliente actualizado (venta atómica `pos_create_order`, cobro ≠ preparación, permisos de cancelar/descontar, F3, F4).
  Verificado: tests/db 24/24 en base recién creada; tsc OK; QA de diseño sin bloqueantes; lint igual que antes (24: 7 errores previos); unitarias OK.
- Cocina endurecida (errores visibles, avance condicionado, aviso de productos agregados). Commit a9002ca.
- Build candidato y `main` OK; compat Safari 12 sin problemas en ambos.
- **Empleados desactivados (decisión del propietario, 2026-12-16):** sin ningún acceso. Hecho: `my_access_status()` y reglas en
  hardening.sql §13 (RLS/RPC, suscripción, inventario, no puede crear negocio), aviso en correo/teléfono/Google, sin onboarding,
  `AccessGuard` para sesiones abiertas (borra copias sin conexión; las ventas sin subir se conservan), Equipo: «Desactivar» ya no
  borra ni bloquea la cuenta y hay «Reactivar»; no ocupan lugar del plan. Pruebas: tests/db/disabled.test.mjs (tests/db 30/30).
- **Pendiente sin decisión:** `change_business_plan` deja al dueño cambiarse de plan sin pagar. No se cambió.
- **Terminado.** tests/db 33/33; E2E flows 12/12 y disabled 6/6; mediciones antes/después; migración sobre datos existentes y reversa probadas.
- Informe: `GASTROOS_ENTREGA_FINAL.md`.
- **Siguiente paso:** ninguno en local. Lo pendiente requiere aprobación o acceso real (sección 8 del informe).
  Servir la app: `node <scratchpad>/app.mjs <carpeta> start -p 3200 -H 127.0.0.1`. E2E: `NODE_PATH=<carpeta con playwright-core>/node_modules node tests/e2e/flows.cjs` con la base recién sembrada.

## Decisiones de diseño (para la fase 2)
- Nueva migración idempotente `supabase/hardening.sql` + `hardening-rollback.sql`.
- Sin escrituras directas a `businesses`/`business_memberships`; `folio_sequences` cerrada; políticas restrictivas por rol.
- Pago ≠ preparación: `orders.paid_total/is_paid`; con cocina activa cobrar no cambia el estado.
- Totales recalculados en la base; venta creada con una RPC atómica (`pos_create_order`, SECURITY INVOKER).
- Descuento: permiso configurable; a cajeros de negocios existentes se les conserva. Cancelar: se hace cumplir el permiso actual.
- Anular/reembolsar un pago con otros vigentes no cancela la orden.

## Segundo encargo (2026-12-16): completar fases 3 y 4
Pedido: rediseño real de navegación/POS/cocina/caja (con la skill de diseño), capturas antes/después en
`docs/entrega-capturas/`, optimizar cuellos medidos y dividir el POS, cerrar `change_business_plan` (solo admin de
plataforma), F7/F9/outbox/R6/R7, regresión y actualizar la entrega. Sin push, deploy ni migrar producción.
No enlazar `node_modules` en copias de trabajo. Copia de `main` para comparar: `git archive` + `npm ci` propio.

Plan: A línea base (rendimiento + capturas "antes") → B riesgos de base/sincronización → C rediseño y división del POS
→ D optimización y medición → E regresión, capturas "después" e informe.

### Segundo encargo: TERMINADO (2026-12-16)
tests/db 36/36, E2E flows 13/13 y disabled 7/7, capturas en `docs/entrega-capturas/`, rendimiento comparado.
Informe actualizado en `GASTROOS_ENTREGA_FINAL.md`. Sin push ni despliegue. Siguiente paso: aprobación del propietario.

## Cuarto encargo (2026-12-16): modo «Food truck · Una persona»
Especificación: GastroOS_FoodTruck.md (6 fases). Sin push ni despliegue.
- **TERMINADO** en local: modo, pruebas, rendimiento, capturas, norma de diseño e informe (`GASTROOS_ENTREGA_FINAL.md`, parte A).
- Pendiente: aprobación, ensayo sobre copia real y pruebas en equipos físicos.
- Escenario local: `node docker/local/seed.mjs` (tras `env.mjs down/up/migrate`) y `node tests/truck/scenario.mjs`.

## Quinto encargo (2026-12-16): ventas unificadas Vender · Pedidos · Caja
- **TERMINADO** en local. Informe: `GASTROOS_ENTREGA_FINAL.md`, parte A. Sin push ni despliegue.
- Se eliminó la pantalla aparte del food truck. Migración nueva: `supabase/order-edits.sql` (+ reversa).
- Probar: `node tests/sales/local.mjs datos`, `node tests/sales/local.mjs`, `node tests/sales/flows.mjs`.
- Siguiente paso: aprobación del propietario y pruebas en equipos físicos.

## Sexto encargo (2026-12-16): punto de venta en una pantalla y colores en todo el sistema
- **TERMINADO** en local. Informe: `GASTROOS_ENTREGA_FINAL.md`, parte A. Sin push ni despliegue.
- Migración nueva: `supabase/order-steps.sql`. Demo: `node tests/sales/local.mjs demo`.
- Siguiente paso: que el propietario confirme ingredientes, apruebe reglas y pruebe en equipos físicos.

## Séptimo encargo (2026-12-17): editor en línea y cola sin internet de producción
- **TERMINADO** en local. Tocar agrega 1; editor en la misma fila (referencia `.git/proto-seleccion.html`).
- Cola sin internet de `origin/main` contra la base migrada: `node tests/db/prod-outbox.mjs` (casos que fallan en la entrega).
- Antes de publicar: sincronizar todos los equipos y decidir el permiso de descuento del cajero.

## Octavo encargo (2026-12-17): apartado «Clientes» con direcciones guardadas (admin, POS y bot)
- **TERMINADO** en local, sin push. Informe: `GASTROOS_ENTREGA_FINAL.md`, parte D. Migración aditiva `supabase/customers-admin.sql` (+ reversa).
- Se despliega solo la app web (main). `services/whatsapp-bot` NO cambia: el motor de la conversación vive en `src/lib/whatsapp/chatbot`.
- Pruebas: `tests/db/customers.test.mjs`, `tests/bot/address.test.mjs`, `tests/sales/customers.mjs`.

## Octavo encargo, ampliación (2026-12-17): eliminar clientes y direcciones
- **TERMINADO** en local. Migración nueva `supabase/customers-delete.sql` (+ reversa), después de `customers-admin.sql`. Pedidos intactos; informe en la parte D de `GASTROOS_ENTREGA_FINAL.md`.
