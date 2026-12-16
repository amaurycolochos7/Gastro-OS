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
- Siguiente paso: escribir `supabase/hardening.sql` + rollback, aplicarlo local y llevar las pruebas a 24/24.
- Fases 2–6: pendientes. Pendiente de Fase 1: build, compat, E2E y mediciones de línea base (se harán contra `main` en un worktree temporal).

## Decisiones de diseño (para la fase 2)
- Nueva migración idempotente `supabase/hardening.sql` + `hardening-rollback.sql`.
- Sin escrituras directas a `businesses`/`business_memberships`; `folio_sequences` cerrada; políticas restrictivas por rol.
- Pago ≠ preparación: `orders.paid_total/is_paid`; con cocina activa cobrar no cambia el estado.
- Totales recalculados en la base; venta creada con una RPC atómica (`pos_create_order`, SECURITY INVOKER).
- Descuento: permiso configurable; a cajeros de negocios existentes se les conserva. Cancelar: se hace cumplir el permiso actual.
- Anular/reembolsar un pago con otros vigentes no cancela la orden.
