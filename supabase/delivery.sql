-- =============================================================================
-- Pedidos por teléfono (para llevar / a domicilio, normalmente NO pagados al pedir)
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/delivery.sql
--
-- Flujo: llaman, se captura nombre + teléfono, dirección y referencia (a domicilio) y con cuánto
-- paga el cliente. El ticket del repartidor dice NO PAGADO, cuánto cobrar, con cuánto paga y el
-- cambio que debe llevar. El cambio NO se guarda: se calcula (pay_with - total) al mostrarlo.
-- =============================================================================

ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_reference text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pay_with numeric(10,2);

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_pay_with_check;
ALTER TABLE orders ADD CONSTRAINT orders_pay_with_check CHECK (pay_with IS NULL OR pay_with >= 0);

COMMENT ON COLUMN orders.delivery_address IS 'Dirección de entrega (pedidos a domicilio).';
COMMENT ON COLUMN orders.delivery_reference IS 'Referencia para el repartidor: "casa azul, portón negro".';
COMMENT ON COLUMN orders.pay_with IS 'Con cuánto paga el cliente en efectivo (para llevarle cambio). El cambio = pay_with - total.';

-- PostgREST: que vea las columnas nuevas sin reiniciar.
NOTIFY pgrst, 'reload schema';
