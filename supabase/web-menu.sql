-- =============================================================================
-- Menú en línea (página pública del negocio) → pedido por WhatsApp
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted ANTES de desplegar la app:
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres < supabase/web-menu.sql
--
-- Flujo:
--   1. El cliente arma su pedido en la página pública (/m/<slug>, o <slug>.gastroos.cloud) y la app guarda un
--      BORRADOR en web_orders con un código corto (WEB-XXXXXX).
--   2. La página lo manda al WhatsApp del negocio con el código en el mensaje.
--   3. El bot reconoce el código, convierte el borrador en una SOLICITUD normal (wa_orders, 'pending') y le contesta
--      al cliente con el resumen, sin volver a preguntarle nada. El cajero la acepta desde el POS como cualquier otra.
--
-- Solo el servidor (service role) lee y escribe web_orders.
-- =============================================================================

-- ── 1. Dirección pública del menú y interruptor ─────────────────────────────
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS menu_slug text;
ALTER TABLE businesses DROP CONSTRAINT IF EXISTS businesses_menu_slug_format;
ALTER TABLE businesses ADD CONSTRAINT businesses_menu_slug_format
  CHECK (menu_slug IS NULL OR menu_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$');
CREATE UNIQUE INDEX IF NOT EXISTS idx_businesses_menu_slug ON businesses (menu_slug) WHERE menu_slug IS NOT NULL;
COMMENT ON COLUMN businesses.menu_slug IS 'Dirección del menú en línea: /m/<slug> y <slug>.gastroos.cloud.';

ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS web_menu_enabled boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN wa_settings.web_menu_enabled IS 'La página pública del menú recibe pedidos (se mandan por WhatsApp con un código que el bot reconoce).';

-- ── 2. Borradores de pedido hechos en la página ─────────────────────────────
CREATE TABLE IF NOT EXISTS web_orders (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  code text NOT NULL UNIQUE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent')),
  service_type text NOT NULL CHECK (service_type IN ('delivery', 'pickup')),
  pickup_branch_id uuid REFERENCES branches(id) ON DELETE SET NULL,
  pickup_point text,
  pickup_info text,
  customer_name text NOT NULL,
  address text,
  reference text,
  location_lat numeric(9,6),
  location_lng numeric(9,6),
  pay_with numeric(10,2) CHECK (pay_with IS NULL OR pay_with >= 0),
  -- [{ "product_id": uuid, "name": text, "price": number, "quantity": int, "notes": text }]  (price ya incluye los extras)
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total numeric(10,2) NOT NULL DEFAULT 0,
  phone text,
  wa_order_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_web_orders_business ON web_orders (business_id, created_at DESC);

ALTER TABLE web_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON web_orders FROM anon, authenticated;
GRANT ALL ON web_orders TO service_role;

-- ── 3. La solicitud del POS sabe de dónde vino y dónde se recoge ────────────
ALTER TABLE wa_orders ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'bot';
ALTER TABLE wa_orders ADD COLUMN IF NOT EXISTS pickup_point text;
ALTER TABLE wa_orders ADD COLUMN IF NOT EXISTS pickup_info text;
ALTER TABLE wa_orders ADD COLUMN IF NOT EXISTS delivery_reference text;
ALTER TABLE wa_orders DROP CONSTRAINT IF EXISTS wa_orders_source_check;
ALTER TABLE wa_orders ADD CONSTRAINT wa_orders_source_check CHECK (source IN ('bot', 'web'));
COMMENT ON COLUMN wa_orders.source IS 'bot = armado en la conversación; web = armado en la página del menú.';

-- ── 4. Dueño: prender/apagar el menú y elegir su dirección ──────────────────
CREATE OR REPLACE FUNCTION set_web_menu(p_business_id uuid, p_enabled boolean, p_slug text)
RETURNS jsonb AS $$
DECLARE
  v_user_id uuid;
  v_slug text;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_ERROR', 'message', 'No autenticado');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM business_memberships
    WHERE business_id = p_business_id AND user_id = v_user_id AND role = 'OWNER' AND status = 'active'
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'No eres dueño de este negocio');
  END IF;

  v_slug := lower(btrim(COALESCE(p_slug, '')));
  IF v_slug = '' THEN v_slug := NULL; END IF;
  IF v_slug IS NOT NULL AND v_slug !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' THEN
    RETURN jsonb_build_object('success', false, 'code', 'BAD_SLUG', 'message', 'La dirección solo puede llevar letras sin acento, números y guiones (3 a 40 caracteres).');
  END IF;
  IF p_enabled AND v_slug IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'BAD_SLUG', 'message', 'Escribe la dirección del menú.');
  END IF;
  IF v_slug IS NOT NULL AND EXISTS (SELECT 1 FROM businesses WHERE menu_slug = v_slug AND id <> p_business_id) THEN
    RETURN jsonb_build_object('success', false, 'code', 'SLUG_TAKEN', 'message', 'Esa dirección ya la usa otro negocio.');
  END IF;

  UPDATE businesses SET menu_slug = v_slug WHERE id = p_business_id;
  INSERT INTO wa_settings (business_id, web_menu_enabled) VALUES (p_business_id, p_enabled)
  ON CONFLICT (business_id) DO UPDATE SET web_menu_enabled = EXCLUDED.web_menu_enabled, updated_at = now();

  RETURN jsonb_build_object('success', true, 'code', 'WEB_MENU_UPDATED', 'enabled', p_enabled, 'slug', v_slug);
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNKNOWN', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION set_web_menu FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_web_menu TO authenticated;
