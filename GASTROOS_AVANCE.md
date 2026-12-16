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
- **Fase 1 (en curso).** Hecho: rama; stack local; las 22 migraciones aplican en una base limpia; datos ficticios.
  Verificado: `folio_sequences` sin RLS y `anon` con SELECT/UPDATE (R2 confirmado).
  Visto en SQL (por probar): miembros desactivados conservan acceso (`active_business_ids_for_user` no filtra estado);
  `get_subscription_status` no comprueba pertenencia.
- `tests/db/*.test.mjs` creadas. Línea base en base limpia: 24 pruebas, 5 pasan, 19 fallan (ver tests/db/linea-base.txt).
  Reproducidos: R1–R5, F1, F2, F5, F6, F8, F9.
  Ejecutar: `node --test --test-concurrency=1 tests/db/*.test.mjs` (dejan datos; para repetir limpio: reset, up, migrate, seed).
- **Fase 2 (casi completa).** `supabase/hardening.sql` + `hardening-rollback.sql` aplicados/revertidos/reaplicados en local.
  Cliente actualizado (venta atómica `pos_create_order`, cobro ≠ preparación, permisos de cancelar/descontar, F3, F4).
  Verificado: tests/db 24/24 en base recién creada; tsc OK; QA de diseño sin bloqueantes; lint igual que antes (24: 7 errores previos); unitarias OK.
- **Siguiente paso:** Cocina (errores visibles, actualización condicionada, aviso de productos agregados) → Fase 3/4 (navegación, rendimiento)
  → Fase 5 (build, compat Safari 12, E2E y mediciones antes/después contra `main` en worktree temporal) → GASTROOS_ENTREGA_FINAL.md.
- Pendiente de revisar: `change_business_plan` deja al dueño cambiarse de plan sin pago (decisión del propietario).

## Decisiones de diseño (para la fase 2)
- Nueva migración idempotente `supabase/hardening.sql` + `hardening-rollback.sql`.
- Sin escrituras directas a `businesses`/`business_memberships`; `folio_sequences` cerrada; políticas restrictivas por rol.
- Pago ≠ preparación: `orders.paid_total/is_paid`; con cocina activa cobrar no cambia el estado.
- Totales recalculados en la base; venta creada con una RPC atómica (`pos_create_order`, SECURITY INVOKER).
- Descuento: permiso configurable; a cajeros de negocios existentes se les conserva. Cancelar: se hace cumplir el permiso actual.
- Anular/reembolsar un pago con otros vigentes no cancela la orden.
