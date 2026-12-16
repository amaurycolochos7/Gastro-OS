-- Reversa de supabase/food-truck.sql: vuelve a las reglas de hardening.sql.
-- Las columnas nuevas se CONSERVAN (guardan número, fila, recibido y referencia de ventas ya hechas);
-- la app anterior las ignora. Para borrarlas, ver el bloque comentado al final.
-- Antes de ejecutarla hay que volver a desplegar la app anterior.
BEGIN;
DROP TRIGGER IF EXISTS d_order_queue_stamps ON public.orders;
DROP FUNCTION IF EXISTS public.order_queue_stamps();
DROP TRIGGER IF EXISTS b_guard_cash_out ON public.cash_movements;
DROP FUNCTION IF EXISTS public.guard_cash_out();
DROP TRIGGER IF EXISTS b_guard_cash_close ON public.cash_registers;
DROP FUNCTION IF EXISTS public.guard_cash_close();
DROP FUNCTION IF EXISTS public.cash_available(uuid);
DROP FUNCTION IF EXISTS public.pos_queue_swap(uuid, timestamptz, uuid, timestamptz);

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
  -- Cobrar no es preparar: con cocina activa el pago no mueve la comanda.
  IF NEW.status = 'PAID' AND OLD.status IN ('OPEN', 'IN_PREP', 'READY', 'DELIVERED')
     AND EXISTS (SELECT 1 FROM businesses WHERE id = NEW.business_id AND kitchen_enabled) THEN
    NEW.status := OLD.status;
  END IF;
  -- Entregada y cubierta: termina (dispara el recibo). Domicilio espera a que salga.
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
    SELECT o.id, o.status, b.kitchen_enabled,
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
      status = CASE WHEN r.had_items AND r.kitchen_enabled AND r.status IN ('READY', 'DELIVERED', 'PAID') THEN 'OPEN' ELSE status END,
      updated_at = now()
    WHERE id = r.id;
    -- App anterior: el cobro llegó antes que los productos; se descuentan ahora.
    IF NOT r.had_items THEN
      PERFORM pos_deduct_inventory(r.id, p.id, p.created_by)
        FROM (SELECT id, created_by FROM payments WHERE order_id = r.id AND status = 'paid' AND deleted_at IS NULL ORDER BY paid_at LIMIT 1) p;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.pos_create_order(p_order jsonb, p_items jsonb, p_payment jsonb DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  o orders := jsonb_populate_record(NULL::orders, p_order);
  v_folio text;
BEGIN
  IF o.id IS NULL OR o.business_id IS NULL THEN RAISE EXCEPTION 'Orden incompleta'; END IF;
  -- Serializa dos envíos simultáneos de la misma venta.
  PERFORM pg_advisory_xact_lock(hashtext(o.id::text));
  SELECT folio INTO v_folio FROM orders WHERE id = o.id;
  IF FOUND THEN RETURN v_folio; END IF;

  IF jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'La orden no tiene productos'; END IF;
  v_folio := get_next_folio(o.business_id);

  INSERT INTO orders (id, business_id, branch_id, folio, status, service_type, table_number, notes,
                      subtotal_snapshot, discount_amount, discount_reason, total_snapshot, created_by, created_at,
                      customer_name, customer_phone, delivery_address, delivery_reference, pay_with, wa_late_at)
  VALUES (o.id, o.business_id, o.branch_id, v_folio, coalesce(o.status, 'OPEN'), coalesce(o.service_type, 'dine_in'), o.table_number, o.notes,
          o.subtotal_snapshot, coalesce(o.discount_amount, 0), o.discount_reason, o.total_snapshot, coalesce(o.created_by, auth.uid()), coalesce(o.created_at, now()),
          o.customer_name, o.customer_phone, o.delivery_address, o.delivery_reference, o.pay_with, o.wa_late_at);

  INSERT INTO order_items (id, order_id, business_id, product_id, name_snapshot, price_snapshot, quantity, notes)
  SELECT i.id, o.id, o.business_id, i.product_id, i.name_snapshot, i.price_snapshot, i.quantity, i.notes
    FROM jsonb_populate_recordset(NULL::order_items, p_items) i;

  IF p_payment IS NOT NULL AND p_payment <> 'null'::jsonb THEN
    INSERT INTO payments (id, order_id, business_id, cash_register_id, amount, method, status, paid_at, created_by)
    SELECT p.id, o.id, o.business_id, p.cash_register_id, p.amount, p.method, 'paid', p.paid_at, coalesce(p.created_by, auth.uid())
      FROM jsonb_populate_record(NULL::payments, p_payment) p;
  END IF;

  RETURN v_folio;
END $$;
CREATE OR REPLACE FUNCTION public.set_permission_override(p_business_id uuid, p_permission text, p_roles text[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_ERROR', 'message', 'No autenticado');
  END IF;
  IF pos_role(p_business_id) IS DISTINCT FROM 'OWNER' THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'No eres dueño de este negocio');
  END IF;
  IF p_permission IS NULL OR p_permission NOT IN ('order:cancel', 'order:discount', 'payment:void', 'payment:refund') THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Permiso no configurable: ' || coalesce(p_permission, 'null'));
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_roles) r WHERE r NOT IN ('CASHIER', 'KITCHEN', 'INVENTORY')) THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Rol no asignable en overrides');
  END IF;
  UPDATE businesses SET permission_overrides = jsonb_set(coalesce(permission_overrides, '{}'::jsonb), ARRAY[p_permission], to_jsonb(p_roles))
   WHERE id = p_business_id;
  RETURN jsonb_build_object('success', true, 'code', 'PERMISSION_UPDATED', 'permission', p_permission, 'roles', p_roles);
END $$;

-- ── Vuelve la lectura anterior de la suscripción ──
-- «registro IS NOT NULL» es falso si cualquier columna es nula (p. ej. notas): un negocio en prueba
-- aparecía «Sin suscripción activa» en la administración.
DO $fix$
BEGIN
  IF to_regprocedure('public.admin_get_business_detail(uuid)') IS NOT NULL THEN
    EXECUTE replace(pg_get_functiondef('public.admin_get_business_detail(uuid)'::regprocedure), 'WHEN v_sub.id IS NOT NULL THEN', 'WHEN v_sub IS NOT NULL THEN');
  END IF;
END $fix$;

NOTIFY pgrst, 'reload schema';
COMMIT;

-- ALTER TABLE public.orders DROP COLUMN IF EXISTS call_number, DROP COLUMN IF EXISTS tracks_prep,
--   DROP COLUMN IF EXISTS queue_at, DROP COLUMN IF EXISTS prep_started_at, DROP COLUMN IF EXISTS ready_at;
-- ALTER TABLE public.payments DROP COLUMN IF EXISTS cash_received, DROP COLUMN IF EXISTS reference;
