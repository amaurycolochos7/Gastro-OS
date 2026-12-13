-- =============================================================================
-- Avisos de WhatsApp: no mandar los que se atrasan por falta de internet
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted ANTES de desplegar la app:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/offline-late-notices.sql
--
-- Regla: si un cambio de una orden se hizo sin internet y tardó MÁS DE 5 MINUTOS en llegar al servidor,
-- ese cambio NO genera avisos al cliente (resumen, «tu pedido está listo», «ya salió», ticket final).
-- La orden y el cobro se guardan igual; solo se omite el aviso.
--
-- Cómo: el POS manda en esa escritura la columna orders.wa_late_at (hora en que se hizo el cambio).
--   · Un BEFORE UPDATE la limpia si la escritura NO la trajo (así no se queda pegada y no apaga avisos
--     de cambios posteriores hechos con internet).
--   · enqueue_wa_for_order() no encola nada mientras wa_late_at tenga valor.
-- =============================================================================

ALTER TABLE orders ADD COLUMN IF NOT EXISTS wa_late_at timestamptz;
COMMENT ON COLUMN orders.wa_late_at IS 'Marca de una escritura que llegó tarde (hecha sin internet hace más de 5 min): no genera avisos de WhatsApp. Se limpia sola en la siguiente escritura.';

CREATE OR REPLACE FUNCTION orders_clear_wa_late()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.wa_late_at IS NOT DISTINCT FROM OLD.wa_late_at THEN
    NEW.wa_late_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS orders_clear_wa_late ON orders;
CREATE TRIGGER orders_clear_wa_late
  BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION orders_clear_wa_late();

-- Igual que la versión vigente (wa-orders.sql), más la salida temprana por wa_late_at.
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

  -- Cambio hecho sin internet que llegó con más de 5 minutos de retraso: sin avisos al cliente.
  IF NEW.wa_late_at IS NOT NULL THEN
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

NOTIFY pgrst, 'reload schema';
