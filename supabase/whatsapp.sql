-- =============================================================================
-- WhatsApp de pedidos (copia del diseño de Forbice)
-- =============================================================================
-- Idempotente: se puede correr varias veces.
--
-- Se corre contra el Postgres del Supabase SELF-HOSTED que vive en Dokploy (infra/supabase),
-- NO contra Supabase Cloud. Dos formas:
--   · Studio del stack (servicio `studio`) → SQL Editor → pegar este archivo.
--   · Desde el VPS:  docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/whatsapp.sql
--     (<contenedor-db> = el del servicio `db`; `docker ps | grep postgres` para verlo)
--
-- Cómo funciona:
--   1. El POS guarda en la orden el nombre y, si el cliente lo da, su teléfono (10 dígitos).
--   2. Un trigger en `orders` encola en `wa_outbox` los avisos que tocan. SOLO si la orden
--      tiene teléfono y el negocio tiene WhatsApp activado (`wa_settings.enabled`):
--        · summary    → al crear la orden (o al agregarle el teléfono después): resumen del pedido.
--        · ready      → pedido PARA LLEVAR que pasa a READY: "tu pedido está listo".
--        · dispatched → pedido A DOMICILIO al que se le marca "Ya salió" (dispatched_at).
--        · receipt    → al FINALIZAR la orden (status CLOSED): imagen del ticket + "gracias por tu preferencia".
--   3. El worker de Next.js (src/lib/whatsapp/worker.ts) reclama los pendientes uno por uno,
--      arma el texto en el momento de enviar (con los productos ya guardados) y lo manda
--      por el bot (services/whatsapp-bot).
--
-- El navegador nunca escribe en wa_outbox: solo el trigger (SECURITY DEFINER) y el servidor
-- (service role). Los miembros del negocio pueden LEER el historial.
-- =============================================================================

-- ── 1. Cliente en la orden ──────────────────────────────────────────────────
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_name text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_phone text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatched_at timestamptz;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_customer_phone_check;
ALTER TABLE orders ADD CONSTRAINT orders_customer_phone_check
  CHECK (customer_phone IS NULL OR customer_phone ~ '^[0-9]{10}$');

COMMENT ON COLUMN orders.customer_phone IS 'Teléfono del cliente, 10 dígitos (México, sin 52). Si existe, se le mandan los avisos por WhatsApp.';
COMMENT ON COLUMN orders.dispatched_at IS 'Cuándo salió el pedido a domicilio (botón "Ya salió" del POS).';

-- ── 2. Ajustes de WhatsApp por negocio ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS wa_settings (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  linked_phone text,
  summary_enabled boolean NOT NULL DEFAULT true,
  ready_enabled boolean NOT NULL DEFAULT true,
  dispatched_enabled boolean NOT NULL DEFAULT true,
  receipt_enabled boolean NOT NULL DEFAULT true,
  -- NULL = se usa el texto por defecto (src/lib/whatsapp/templates.ts)
  summary_template text,
  ready_template text,
  dispatched_template text,
  receipt_template text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE wa_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wa_settings_select" ON wa_settings;
CREATE POLICY "wa_settings_select" ON wa_settings
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));

-- Solo el dueño cambia los ajustes (los textos y qué avisos se mandan).
DROP POLICY IF EXISTS "wa_settings_owner_write" ON wa_settings;
CREATE POLICY "wa_settings_owner_write" ON wa_settings
  FOR ALL
  USING (business_id IN (
    SELECT business_id FROM business_memberships
    WHERE user_id = auth.uid() AND role = 'OWNER' AND status = 'active'
  ))
  WITH CHECK (business_id IN (
    SELECT business_id FROM business_memberships
    WHERE user_id = auth.uid() AND role = 'OWNER' AND status = 'active'
  ));

-- ── 3. Cola de mensajes ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wa_outbox (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('summary', 'ready', 'dispatched', 'receipt')),
  phone text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  body text,
  send_after timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz DEFAULT now(),
  UNIQUE (order_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_wa_outbox_pending ON wa_outbox(send_after) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_wa_outbox_business ON wa_outbox(business_id, created_at DESC);

ALTER TABLE wa_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wa_outbox_select" ON wa_outbox;
CREATE POLICY "wa_outbox_select" ON wa_outbox
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));
-- Sin políticas de INSERT/UPDATE/DELETE: el cliente no puede escribir.

-- ── 4. Trigger: encolar avisos ──────────────────────────────────────────────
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

  -- Resumen: al crear la orden con teléfono, o cuando se le agrega/corrige el teléfono.
  -- Espera unos segundos: los productos se guardan justo después de la orden.
  IF TG_OP = 'INSERT' OR OLD.customer_phone IS DISTINCT FROM NEW.customer_phone THEN
    INSERT INTO wa_outbox (business_id, order_id, kind, phone, send_after)
    VALUES (NEW.business_id, NEW.id, 'summary', NEW.customer_phone, now() + interval '8 seconds')
    ON CONFLICT (order_id, kind) DO UPDATE
      SET phone = EXCLUDED.phone, status = 'pending', attempts = 0, last_error = NULL,
          send_after = EXCLUDED.send_after, locked_at = NULL
      -- Solo se reintenta si el anterior no salió (número equivocado que se corrigió).
      WHERE wa_outbox.status IN ('failed', 'skipped') AND wa_outbox.phone <> EXCLUDED.phone;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Para llevar: cocina lo marca como Lista.
    IF NEW.service_type = 'takeaway' AND NEW.status = 'READY' AND OLD.status IS DISTINCT FROM 'READY' THEN
      INSERT INTO wa_outbox (business_id, order_id, kind, phone)
      VALUES (NEW.business_id, NEW.id, 'ready', NEW.customer_phone)
      ON CONFLICT (order_id, kind) DO NOTHING;
    END IF;

    -- Orden finalizada: se manda la imagen del ticket (el worker la dibuja al enviar).
    IF NEW.status = 'CLOSED' AND OLD.status IS DISTINCT FROM 'CLOSED' THEN
      INSERT INTO wa_outbox (business_id, order_id, kind, phone)
      VALUES (NEW.business_id, NEW.id, 'receipt', NEW.customer_phone)
      ON CONFLICT (order_id, kind) DO NOTHING;
    END IF;

    -- A domicilio: botón "Ya salió".
    IF NEW.dispatched_at IS NOT NULL AND OLD.dispatched_at IS NULL THEN
      INSERT INTO wa_outbox (business_id, order_id, kind, phone)
      VALUES (NEW.business_id, NEW.id, 'dispatched', NEW.customer_phone)
      ON CONFLICT (order_id, kind) DO NOTHING;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION enqueue_wa_for_order() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_orders_enqueue_wa ON orders;
CREATE TRIGGER trg_orders_enqueue_wa
  AFTER INSERT OR UPDATE OF status, customer_phone, dispatched_at ON orders
  FOR EACH ROW EXECUTE FUNCTION enqueue_wa_for_order();

-- ── 5. Reclamar trabajo (solo el servidor) ──────────────────────────────────
-- Devuelve hasta p_limit mensajes listos y los marca 'sending'. SKIP LOCKED: si algún día
-- corren dos instancias de la app, nunca mandan el mismo mensaje dos veces.
-- Los que se quedaron en 'sending' más de 5 min (la app se reinició a medio envío) vuelven a la cola.
CREATE OR REPLACE FUNCTION wa_outbox_claim(p_limit integer DEFAULT 1)
RETURNS SETOF wa_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE wa_outbox SET status = 'pending', locked_at = NULL
  WHERE status = 'sending' AND locked_at < now() - interval '5 minutes';

  RETURN QUERY
  UPDATE wa_outbox o
  SET status = 'sending', locked_at = now(), attempts = o.attempts + 1
  WHERE o.id IN (
    SELECT id FROM wa_outbox
    WHERE status = 'pending' AND send_after <= now()
    ORDER BY send_after
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  RETURNING o.*;
END;
$$;

REVOKE ALL ON FUNCTION wa_outbox_claim(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION wa_outbox_claim(integer) TO service_role;

-- ── 6. Ticket por WhatsApp al finalizar la orden (instalaciones que ya tenían las tablas) ──
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS receipt_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS receipt_template text;

ALTER TABLE wa_outbox DROP CONSTRAINT IF EXISTS wa_outbox_kind_check;
ALTER TABLE wa_outbox ADD CONSTRAINT wa_outbox_kind_check
  CHECK (kind IN ('summary', 'ready', 'dispatched', 'receipt'));
