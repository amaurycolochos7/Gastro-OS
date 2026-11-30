-- =============================================================================
-- Permisos de funciones SECURITY DEFINER (auditoría 30-nov-2026)
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/revoke-anon-execute.sql
--
-- Supabase concede EXECUTE a anon/authenticated en cada función nueva (privilegios por defecto);
-- `REVOKE ALL ... FROM PUBLIC` no lo quita.
--
-- apply_plan_limits_to_business no valida quién llama: cualquiera (incluso sin sesión) podía
-- ponerle a un negocio los límites de cualquier plan (p. ej. Premium sin pagar). Solo la usan
-- otras funciones SECURITY DEFINER (alta de negocio, asignar/cambiar plan), que corren como el
-- dueño de la base, así que se quita a anon y authenticated sin afectar esos flujos.
-- get_subscription_status y get_cash_register_summary: la app las llama siempre con sesión.
-- =============================================================================

BEGIN;

REVOKE EXECUTE ON FUNCTION apply_plan_limits_to_business(uuid, uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION get_cash_register_summary(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION get_cash_register_summary(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION get_cash_register_summary(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION get_subscription_status(uuid) FROM anon;

COMMIT;
