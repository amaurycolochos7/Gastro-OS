-- =============================================================================
-- Pedidos que llegan por el bot de WhatsApp (solicitud → el cajero acepta → entra a la cola)
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted ANTES de desplegar la app
-- (haz antes un pg_dump de respaldo, ver docs/DESPLIEGUE-WHATSAPP-IMPRESION.md):
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres < supabase/wa-orders.sql
--
-- Flujo:
--   1. El cliente confirma su resumen en el chat → el bot guarda una SOLICITUD en wa_orders (status 'pending').
--   2. El POS la recibe por realtime, suena y muestra una notificación. El cajero la acepta o la rechaza
--      (ruta /api/whatsapp/orders). Al aceptar se crea la orden normal (orders + order_items) en la cola.
--   3. Si el cliente agrega más productos después y confirma, el bot los suma a esa orden solo y la marca
--      con orders.wa_changed = true para que el POS la pinte de otro color hasta que el cajero la abra.
--
-- Solo el servidor (service role) escribe en wa_orders; el navegador solo la lee (RLS por negocio).
-- =============================================================================

-- ── 1. Solicitudes ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wa_orders (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  phone text NOT NULL CHECK (phone ~ '^[0-9]{10,15}$'),
  customer_name text,
  service_type text NOT NULL CHECK (service_type IN ('delivery', 'pickup')),
  address text,
  location_lat numeric(9,6),
  location_lng numeric(9,6),
  pay_with numeric(10,2) CHECK (pay_with IS NULL OR pay_with >= 0),
  -- [{ "product_id": uuid, "name": text, "price": number, "quantity": int, "notes": text }]
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total numeric(10,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
  reject_reason text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wa_orders_business_status ON wa_orders (business_id, status, created_at DESC);

ALTER TABLE wa_orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "wa_orders_select" ON wa_orders;
CREATE POLICY "wa_orders_select" ON wa_orders
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));
-- Sin políticas de INSERT/UPDATE/DELETE: el navegador no puede escribir.
REVOKE ALL ON wa_orders FROM anon, authenticated;
GRANT SELECT ON wa_orders TO authenticated;
GRANT ALL ON wa_orders TO service_role;

-- ── 2. Marcas en la orden ───────────────────────────────────────────────────
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wa_order_id uuid;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wa_changed boolean NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS wa_changed_at timestamptz;

COMMENT ON COLUMN orders.source IS 'De dónde vino la orden: NULL = capturada en el POS, ''whatsapp'' = la tomó el bot y la aceptó un cajero.';
COMMENT ON COLUMN orders.wa_changed IS 'El cliente agregó productos por WhatsApp y el cajero aún no lo ha visto (el POS la pinta de otro color).';

-- ── 3. Ajustes del bot: ingredientes ────────────────────────────────────────
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_ingredients text;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_ingredient_category_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE wa_settings DROP CONSTRAINT IF EXISTS wa_settings_bot_ingredients_len;
ALTER TABLE wa_settings ADD CONSTRAINT wa_settings_bot_ingredients_len
  CHECK (bot_ingredients IS NULL OR char_length(bot_ingredients) <= 400);

COMMENT ON COLUMN wa_settings.bot_ingredients IS 'Ingredientes de los productos que llevan «todo» (separados por coma). El bot pregunta si va con todos o sin alguno.';
COMMENT ON COLUMN wa_settings.bot_ingredient_category_ids IS 'Categorías cuyos productos llevan esos ingredientes (p. ej. Hamburguesas).';

-- ── 4. Avisos al cliente: el resumen ya lo vio en el chat ───────────────────
-- Igual que antes, salvo que a las órdenes que vienen de WhatsApp no se les manda el «resumen» al crearse
-- (el cliente acaba de confirmarlo en la conversación). «Lista», «en camino» y el ticket final siguen igual.
CREATE OR REPLACE FUNCTION enqueue_wa_for_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.customer_phone IS NULL OR NEW.deleted_at IS NOT NULL OR NEW.status = 'CANCELLED' THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM wa_settings WHERE business_id = NEW.business_id AND enabled) THEN
    RETURN NEW;
  END IF;

  IF NEW.source IS DISTINCT FROM 'whatsapp'
     AND (TG_OP = 'INSERT' OR OLD.customer_phone IS DISTINCT FROM NEW.customer_phone) THEN
    INSERT INTO wa_outbox (business_id, order_id, kind, phone, send_after)
    VALUES (NEW.business_id, NEW.id, 'summary', NEW.customer_phone, now() + interval '8 seconds')
    ON CONFLICT (order_id, kind) DO UPDATE
      SET phone = EXCLUDED.phone, status = 'pending', attempts = 0, last_error = NULL,
          send_after = EXCLUDED.send_after, locked_at = NULL
      WHERE wa_outbox.status IN ('failed', 'skipped') AND wa_outbox.phone <> EXCLUDED.phone;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.service_type = 'takeaway' AND NEW.status = 'READY' AND OLD.status IS DISTINCT FROM 'READY' THEN
      INSERT INTO wa_outbox (business_id, order_id, kind, phone)
      VALUES (NEW.business_id, NEW.id, 'ready', NEW.customer_phone)
      ON CONFLICT (order_id, kind) DO NOTHING;
    END IF;

    IF NEW.status = 'CLOSED' AND OLD.status IS DISTINCT FROM 'CLOSED' THEN
      INSERT INTO wa_outbox (business_id, order_id, kind, phone)
      VALUES (NEW.business_id, NEW.id, 'receipt', NEW.customer_phone)
      ON CONFLICT (order_id, kind) DO NOTHING;
    END IF;

    IF NEW.dispatched_at IS NOT NULL AND OLD.dispatched_at IS NULL THEN
      INSERT INTO wa_outbox (business_id, order_id, kind, phone)
      VALUES (NEW.business_id, NEW.id, 'dispatched', NEW.customer_phone)
      ON CONFLICT (order_id, kind) DO NOTHING;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION enqueue_wa_for_order() FROM PUBLIC, anon, authenticated;

-- ── 5. Realtime: el POS escucha las solicitudes nuevas ──────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'wa_orders'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.wa_orders;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
