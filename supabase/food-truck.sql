-- ============================================================================
-- food-truck.sql — modo «Food truck · Una persona».
--
-- Se aplica DESPUÉS de hardening.sql y ANTES de desplegar la app que lo usa. Repetible.
-- Solo agrega columnas opcionales y reglas: la app anterior sigue funcionando igual.
-- Si se vuelve a aplicar hardening.sql, hay que aplicar este archivo otra vez.
-- Reversa: supabase/food-truck-rollback.sql
-- ============================================================================
BEGIN;

-- ── 1. Columnas ─────────────────────────────────────────────────────────────
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS call_number integer;          -- número corto para llamar al cliente
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS tracks_prep boolean NOT NULL DEFAULT false; -- cobrar no cambia la preparación
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS queue_at timestamptz;         -- lugar en la fila (null = llegada)
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS prep_started_at timestamptz;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS ready_at timestamptz;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS cash_received numeric(10,2); -- null en pagos anteriores: dato no disponible
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS reference text;

-- ── 2. Número corto y sellos de preparación ─────────────────────────────────
-- El dispositivo manda su número (también sin internet) y aquí no se cambia: el cliente ya lo escuchó.
CREATE OR REPLACE FUNCTION public.order_queue_stamps()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_day timestamptz;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.call_number IS NULL THEN
      PERFORM pg_advisory_xact_lock(hashtext(coalesce(NEW.branch_id, NEW.business_id)::text || '_call'));
      v_day := date_trunc('day', coalesce(NEW.created_at, now()) AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City';
      SELECT coalesce(max(call_number), 0) + 1 INTO NEW.call_number FROM orders
       WHERE business_id = NEW.business_id AND branch_id IS NOT DISTINCT FROM NEW.branch_id
         AND created_at >= v_day AND created_at < v_day + interval '1 day';
    END IF;
    RETURN NEW;
  END IF;

  NEW.call_number := coalesce(OLD.call_number, NEW.call_number);
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'IN_PREP' THEN
      NEW.prep_started_at := coalesce(NEW.prep_started_at, now());
    ELSIF NEW.status = 'READY' AND NEW.ready_at IS NOT DISTINCT FROM OLD.ready_at THEN
      NEW.ready_at := now();
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- b_guard_order (permisos) corre antes; c_order_invariants (estado final) antes que este.
DROP TRIGGER IF EXISTS d_order_queue_stamps ON public.orders;
CREATE TRIGGER d_order_queue_stamps BEFORE INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.order_queue_stamps();

-- ── 3. Cobrar no prepara (también sin monitor de cocina) ────────────────────
CREATE OR REPLACE FUNCTION public.order_invariants()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.status = 'CANCELLED' AND NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'Una orden cancelada no se puede reactivar';
  END IF;
  IF NEW.status = 'CANCELLED' AND OLD.status <> 'CANCELLED'
     AND EXISTS (SELECT 1 FROM payments WHERE order_id = NEW.id AND status = 'paid' AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'La orden tiene pagos: anúlalos o reembólsalos antes de cancelar';
  END IF;
  IF NEW.status = 'PAID' AND OLD.status IN ('OPEN', 'IN_PREP', 'READY', 'DELIVERED')
     AND (NEW.tracks_prep OR EXISTS (SELECT 1 FROM businesses WHERE id = NEW.business_id AND kitchen_enabled)) THEN
    NEW.status := OLD.status;
  END IF;
  IF NEW.status = 'DELIVERED' AND NEW.paid_total > 0 AND NEW.paid_total >= coalesce(NEW.total_snapshot, 0) - 0.01
     AND (NEW.service_type IS DISTINCT FROM 'delivery' OR NEW.dispatched_at IS NOT NULL) THEN
    NEW.status := 'CLOSED';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.order_items_after_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT o.id, o.status, (b.kitchen_enabled OR o.tracks_prep) AS prepares,
           EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.id NOT IN (SELECT id FROM new_rows)) AS had_items,
           (SELECT coalesce(sum(i.price_snapshot * i.quantity), 0) FROM order_items i WHERE i.order_id = o.id) AS subtotal
    FROM orders o JOIN businesses b ON b.id = o.business_id
    WHERE o.id IN (SELECT order_id FROM new_rows)
    FOR NO KEY UPDATE OF o
  LOOP
    UPDATE orders SET
      subtotal_snapshot = r.subtotal,
      total_snapshot = greatest(0, r.subtotal - coalesce(discount_amount, 0)),
      items_added_at = CASE WHEN r.had_items THEN now() ELSE items_added_at END,
      status = CASE WHEN r.had_items AND r.prepares AND r.status IN ('READY', 'DELIVERED', 'PAID') THEN 'OPEN' ELSE status END,
      updated_at = now()
    WHERE id = r.id;
    IF NOT r.had_items THEN
      PERFORM pos_deduct_inventory(r.id, p.id, p.created_by)
        FROM (SELECT id, created_by FROM payments WHERE order_id = r.id AND status = 'paid' AND deleted_at IS NULL ORDER BY paid_at LIMIT 1) p;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

-- ── 4. Venta atómica: guarda también número, fila, recibido y referencia ────
CREATE OR REPLACE FUNCTION public.pos_create_order(p_order jsonb, p_items jsonb, p_payment jsonb DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  o orders := jsonb_populate_record(NULL::orders, p_order);
  v_folio text;
BEGIN
  IF o.id IS NULL OR o.business_id IS NULL THEN RAISE EXCEPTION 'Orden incompleta'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(o.id::text));
  SELECT folio INTO v_folio FROM orders WHERE id = o.id;
  IF FOUND THEN RETURN v_folio; END IF;

  IF jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'La orden no tiene productos'; END IF;
  v_folio := get_next_folio(o.business_id);

  INSERT INTO orders (id, business_id, branch_id, folio, status, service_type, table_number, notes,
                      subtotal_snapshot, discount_amount, discount_reason, total_snapshot, created_by, created_at,
                      customer_name, customer_phone, delivery_address, delivery_reference, pay_with, wa_late_at,
                      call_number, tracks_prep, queue_at)
  VALUES (o.id, o.business_id, o.branch_id, v_folio, coalesce(o.status, 'OPEN'), coalesce(o.service_type, 'dine_in'), o.table_number, o.notes,
          o.subtotal_snapshot, coalesce(o.discount_amount, 0), o.discount_reason, o.total_snapshot, coalesce(o.created_by, auth.uid()), coalesce(o.created_at, now()),
          o.customer_name, o.customer_phone, o.delivery_address, o.delivery_reference, o.pay_with, o.wa_late_at,
          o.call_number, coalesce(o.tracks_prep, false), o.queue_at);

  INSERT INTO order_items (id, order_id, business_id, product_id, name_snapshot, price_snapshot, quantity, notes)
  SELECT i.id, o.id, o.business_id, i.product_id, i.name_snapshot, i.price_snapshot, i.quantity, i.notes
    FROM jsonb_populate_recordset(NULL::order_items, p_items) i;

  IF p_payment IS NOT NULL AND p_payment <> 'null'::jsonb THEN
    INSERT INTO payments (id, order_id, business_id, cash_register_id, amount, method, status, paid_at, created_by, cash_received, reference)
    SELECT p.id, o.id, o.business_id, p.cash_register_id, p.amount, p.method, 'paid', p.paid_at, coalesce(p.created_by, auth.uid()), p.cash_received, p.reference
      FROM jsonb_populate_record(NULL::payments, p_payment) p;
  END IF;

  RETURN v_folio;
END $$;

-- ── 5. Adelantar en la fila ─────────────────────────────────────────────────
-- Intercambia dos pedidos en espera solo si siguen donde el dispositivo los vio.
-- false = la fila cambió en otro equipo (no se toca nada).
CREATE OR REPLACE FUNCTION public.pos_queue_swap(p_a uuid, p_a_at timestamptz, p_b uuid, p_b_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  a record;
  b record;
BEGIN
  PERFORM 1 FROM orders WHERE id IN (p_a, p_b) ORDER BY id FOR NO KEY UPDATE;
  SELECT status, coalesce(queue_at, created_at) AS at INTO a FROM orders WHERE id = p_a;
  SELECT status, coalesce(queue_at, created_at) AS at INTO b FROM orders WHERE id = p_b;
  IF a.at IS NULL OR b.at IS NULL THEN RETURN false; END IF;
  IF a.at = p_b_at AND b.at = p_a_at THEN RETURN true; END IF;   -- reenvío
  IF a.status <> 'OPEN' OR b.status <> 'OPEN' OR a.at <> p_a_at OR b.at <> p_b_at THEN RETURN false; END IF;
  UPDATE orders SET queue_at = p_b_at, updated_at = now() WHERE id = p_a;
  UPDATE orders SET queue_at = p_a_at, updated_at = now() WHERE id = p_b;
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_queue_swap(uuid, timestamptz, uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_queue_swap(uuid, timestamptz, uuid, timestamptz) TO authenticated, service_role;

-- ── 6. No sacar de la caja más efectivo del que hay ─────────────────────────
CREATE OR REPLACE FUNCTION public.cash_available(p_register uuid)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (public.get_cash_register_summary(p_register)->>'expected_cash')::numeric;
$$;
REVOKE EXECUTE ON FUNCTION public.cash_available(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cash_available(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_cash_out()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user = 'authenticated' AND NEW.type = 'out'
     AND NOT EXISTS (SELECT 1 FROM cash_movements WHERE id = NEW.id)
     AND NEW.amount > public.cash_available(NEW.cash_register_id) + 0.005 THEN
    RAISE EXCEPTION 'No hay tanto efectivo en la caja';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_guard_cash_out ON public.cash_movements;
CREATE TRIGGER b_guard_cash_out BEFORE INSERT ON public.cash_movements
  FOR EACH ROW EXECUTE FUNCTION public.guard_cash_out();

-- Al cerrar: ni un sueldo que deje la caja en negativo ni un fondo mayor que lo contado.
CREATE OR REPLACE FUNCTION public.guard_cash_close()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status = 'open' AND NEW.status = 'closed' THEN
    IF coalesce(NEW.expected_cash_snapshot, 0) < -0.005 THEN
      RAISE EXCEPTION 'El sueldo es mayor que el efectivo de la caja';
    END IF;
    IF coalesce(NEW.keep_float_amount, 0) < 0 OR coalesce(NEW.keep_float_amount, 0) > coalesce(NEW.counted_cash, 0) + 0.005 THEN
      RAISE EXCEPTION 'No puedes dejar más efectivo del que contaste';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_guard_cash_close ON public.cash_registers;
CREATE TRIGGER b_guard_cash_close BEFORE UPDATE ON public.cash_registers
  FOR EACH ROW EXECUTE FUNCTION public.guard_cash_close();

-- ── 7. El dueño puede permitir al cajero preparar (empezar y marcar listo) ─
CREATE OR REPLACE FUNCTION public.set_permission_override(p_business_id uuid, p_permission text, p_roles text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_ERROR', 'message', 'No autenticado');
  END IF;
  IF pos_role(p_business_id) IS DISTINCT FROM 'OWNER' THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'No eres dueño de este negocio');
  END IF;
  IF p_permission IS NULL OR p_permission NOT IN ('order:cancel', 'order:discount', 'order:change_status', 'payment:void', 'payment:refund') THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Permiso no configurable: ' || coalesce(p_permission, 'null'));
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_roles) r WHERE r NOT IN ('CASHIER', 'KITCHEN', 'INVENTORY')) THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Rol no asignable en overrides');
  END IF;
  UPDATE businesses SET permission_overrides = jsonb_set(coalesce(permission_overrides, '{}'::jsonb), ARRAY[p_permission], to_jsonb(p_roles))
   WHERE id = p_business_id;
  RETURN jsonb_build_object('success', true, 'code', 'PERMISSION_UPDATED', 'permission', p_permission, 'roles', p_roles);
END $$;

-- ── 7. Suscripción visible en administración ──
-- «registro IS NOT NULL» es falso si cualquier columna es nula (p. ej. notas): un negocio en prueba
-- aparecía «Sin suscripción activa» en la administración.
DO $fix$
BEGIN
  IF to_regprocedure('public.admin_get_business_detail(uuid)') IS NOT NULL THEN
    EXECUTE replace(pg_get_functiondef('public.admin_get_business_detail(uuid)'::regprocedure), 'WHEN v_sub IS NOT NULL THEN', 'WHEN v_sub.id IS NOT NULL THEN');
  END IF;
END $fix$;

NOTIFY pgrst, 'reload schema';
COMMIT;
