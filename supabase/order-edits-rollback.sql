-- Reversa de order-edits.sql: deja las funciones como estaban antes.
-- No borra datos: las devoluciones ya registradas (pagos negativos), el historial de cambios y la
-- columna de porcentaje se conservan, así la caja y los reportes siguen cuadrando.
BEGIN;

DROP FUNCTION IF EXISTS public.pos_edit_order(jsonb);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.payments WHERE amount < 0) THEN
    ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_amount_check;
    ALTER TABLE public.payments ADD CONSTRAINT payments_amount_check CHECK (amount > 0);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.auto_deduct_inventory_on_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'paid' THEN PERFORM pos_deduct_inventory(NEW.order_id, NEW.id, NEW.created_by); END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_daily_payment_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_count int;
  max_limit int;
BEGIN
  IF NEW.status != 'paid' OR EXISTS (SELECT 1 FROM payments WHERE id = NEW.id) THEN RETURN NEW; END IF;
  IF NEW.paid_at IS NULL THEN NEW.paid_at := now(); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.business_id::text || '_payments'));
  SELECT count(*) INTO current_count FROM payments
   WHERE business_id = NEW.business_id AND status = 'paid' AND deleted_at IS NULL
     AND paid_at >= (date_trunc('day', now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City');
  SELECT coalesce(limits_orders_day, 200) INTO max_limit FROM businesses WHERE id = NEW.business_id;
  IF current_count >= max_limit THEN
    RAISE EXCEPTION 'Límite diario de ventas alcanzado (% de %)', current_count, max_limit;
  END IF;
  RETURN NEW;
END $$;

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

CREATE OR REPLACE FUNCTION public.reverse_inventory_on_refund_void()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  v_type text;
  v_folio text;
  v_movement uuid;
  v_stock numeric;
BEGIN
  IF NOT (OLD.status = 'paid' AND NEW.status IN ('refunded', 'void')) THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM payments WHERE order_id = NEW.order_id AND id <> NEW.id AND status = 'paid' AND deleted_at IS NULL) THEN
    RETURN NEW;
  END IF;
  v_type := CASE WHEN NEW.status = 'refunded' THEN 'refund' ELSE 'void' END;
  SELECT folio INTO v_folio FROM orders WHERE id = NEW.order_id;

  FOR r IN
    SELECT im.item_id, im.delta, im.ref_entity_id
      FROM inventory_movements im
      JOIN payments p ON p.id = im.ref_entity_id
     WHERE p.order_id = NEW.order_id AND im.type = 'auto_sale' AND im.deleted_at IS NULL
     ORDER BY im.item_id
  LOOP
    v_movement := NULL;
    INSERT INTO inventory_movements (business_id, item_id, type, delta, ref_entity_id, reason, created_by)
    VALUES (NEW.business_id, r.item_id, v_type, -r.delta, r.ref_entity_id, format('Reversa %s - Folio: %s', v_type, v_folio), NEW.created_by)
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_movement;
    IF v_movement IS NOT NULL THEN
      UPDATE inventory_items SET stock_current = stock_current - r.delta WHERE id = r.item_id RETURNING stock_current INTO v_stock;
      INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
      VALUES (NEW.business_id, NEW.created_by, v_type, 'inventory', r.item_id,
        jsonb_build_object('type', v_type, 'delta', -r.delta, 'new_stock', v_stock, 'movement_id', v_movement,
                           'payment_id', NEW.id, 'order_id', NEW.order_id, 'folio', v_folio));
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.pos_reverse_payment(p_payment_id uuid, p_reason text, p_kind text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_payment record;
  v_order record;
  v_role text;
  v_open boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated'; END IF;
  SELECT * INTO v_payment FROM payments WHERE id = p_payment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;

  v_role := pos_role(v_payment.business_id);
  IF v_role IS NULL OR NOT business_role_can(v_payment.business_id, v_role, 'payment:' || p_kind) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF v_payment.branch_id NOT IN (SELECT accessible_branch_ids_for_user()) THEN RAISE EXCEPTION 'Forbidden'; END IF;

  SELECT * INTO v_order FROM orders WHERE id = v_payment.order_id FOR NO KEY UPDATE;
  SELECT * INTO v_payment FROM payments WHERE id = p_payment_id FOR UPDATE;
  IF v_payment.status <> 'paid' THEN
    RAISE EXCEPTION 'Only paid payments can be %. Current status: %', CASE p_kind WHEN 'void' THEN 'voided' ELSE 'refunded' END, v_payment.status;
  END IF;

  v_open := EXISTS (SELECT 1 FROM cash_registers WHERE id = v_payment.cash_register_id AND status = 'open' AND deleted_at IS NULL);
  IF p_kind = 'void' AND NOT v_open THEN RAISE EXCEPTION 'No open cash register found. Use refund instead.'; END IF;
  IF p_kind = 'refund' AND v_open THEN RAISE EXCEPTION 'Cannot refund payment from current open cash register. Use void instead.'; END IF;

  IF p_kind = 'void' THEN
    UPDATE payments SET status = 'void', void_reason = p_reason, voided_at = now(), updated_at = now() WHERE id = p_payment_id;
  ELSE
    UPDATE payments SET status = 'refunded', refund_reason = p_reason, refunded_at = now(), updated_at = now() WHERE id = p_payment_id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM payments WHERE order_id = v_payment.order_id AND status = 'paid' AND deleted_at IS NULL) THEN
    UPDATE orders SET status = 'CANCELLED', cancelled_at = now(), updated_at = now()
     WHERE id = v_payment.order_id AND status <> 'CANCELLED';
  ELSE
    -- Queda saldo pendiente: la cuenta vuelve a poder cobrarse.
    UPDATE orders SET status = CASE status WHEN 'PAID' THEN 'OPEN' WHEN 'CLOSED' THEN 'DELIVERED' ELSE status END, updated_at = now()
     WHERE id = v_payment.order_id AND NOT is_paid;
  END IF;

  INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
  VALUES (v_payment.business_id, auth.uid(), p_kind, 'payment', p_payment_id,
    jsonb_build_object('reason', p_reason, 'order_id', v_payment.order_id, 'folio', v_order.folio,
                       'amount', v_payment.amount, 'method', v_payment.method));
  RETURN json_build_object('success', true, 'folio', v_order.folio);
END $$;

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

CREATE OR REPLACE FUNCTION public.guard_inventory_movement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Los automáticos vienen de pagos; los manuales, de una persona con membresía vigente.
  IF coalesce(auth.role(), '') = 'authenticated' AND pos_role(NEW.business_id) IS NULL THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  IF NEW.type NOT IN ('auto_sale', 'void', 'refund') AND coalesce(auth.role(), '') = 'authenticated'
     AND coalesce(pos_role(NEW.business_id), '') NOT IN ('OWNER', 'ADMIN', 'INVENTORY') THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.get_cash_register_summary(p_cash_register_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_register record;
  v_sales_by_method jsonb;
  v_cash_in numeric := 0;
  v_cash_out numeric := 0;
  v_payroll_out numeric := 0;
  v_voids_by_method jsonb;
  v_refunds_by_method jsonb;
  v_expected_cash numeric := 0;
  v_warnings jsonb := '[]'::jsonb;
  v_orphan_count integer := 0;
  v_pending_count integer := 0;
  v_period_end timestamptz;
  v_sales_total numeric := 0;
  v_orders_count integer := 0;
  v_products jsonb;
  v_staff jsonb;
BEGIN
  SELECT * INTO v_register FROM cash_registers WHERE id = p_cash_register_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cash register not found'; END IF;

  -- Solo miembros del negocio (o el servidor / un administrador de la base).
  IF coalesce(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin')
     AND NOT EXISTS (
       SELECT 1 FROM business_memberships
       WHERE user_id = auth.uid() AND business_id = v_register.business_id AND status = 'active'
         AND v_register.branch_id IN (SELECT accessible_branch_ids_for_user())
     ) THEN
    RAISE EXCEPTION 'Sin acceso a esta caja';
  END IF;

  v_period_end := COALESCE(v_register.closed_at, NOW());

  SELECT jsonb_object_agg(method, total)
  INTO v_sales_by_method
  FROM (
    SELECT method, COALESCE(SUM(amount), 0) as total
    FROM payments
    WHERE cash_register_id = p_cash_register_id
    AND status = 'paid'
    GROUP BY method
  ) t;

  SELECT COALESCE(SUM(amount), 0), COUNT(DISTINCT order_id)
  INTO v_sales_total, v_orders_count
  FROM payments
  WHERE cash_register_id = p_cash_register_id AND status = 'paid';

  SELECT
    COALESCE(SUM(CASE WHEN type = 'in' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN type = 'out' AND kind <> 'close' AND reason != 'Retiro de Cierre' THEN amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN type = 'out' AND kind = 'payroll' THEN amount ELSE 0 END), 0)
  INTO v_cash_in, v_cash_out, v_payroll_out
  FROM cash_movements
  WHERE cash_register_id = p_cash_register_id
  AND deleted_at IS NULL;

  SELECT jsonb_object_agg(method, total) INTO v_voids_by_method
  FROM (
        SELECT method, COALESCE(SUM(amount), 0) as total
        FROM payments WHERE cash_register_id = p_cash_register_id AND status = 'void' GROUP BY method
  ) t;

  SELECT jsonb_object_agg(method, total) INTO v_refunds_by_method
  FROM (
        SELECT method, COALESCE(SUM(amount), 0) as total
        FROM payments WHERE cash_register_id = p_cash_register_id AND status = 'refunded' GROUP BY method
  ) t;

  v_expected_cash := v_register.opening_amount
    + COALESCE((v_sales_by_method->>'cash')::numeric, 0)
    + v_cash_in
    - v_cash_out
    - COALESCE((v_refunds_by_method->>'cash')::numeric, 0)
    - COALESCE((v_voids_by_method->>'cash')::numeric, 0);

  SELECT COUNT(*) INTO v_orphan_count
  FROM payments
  WHERE business_id = v_register.business_id
    AND branch_id = v_register.branch_id
    AND cash_register_id IS NULL
    AND status = 'paid'
    AND paid_at BETWEEN v_register.opened_at AND v_period_end;

  IF v_orphan_count > 0 THEN
    v_warnings := v_warnings || jsonb_build_object(
      'type', 'orphan_payment_cash_register',
      'severity', 'info',
      'message', format('%s pagos sin caja asignada en este periodo', v_orphan_count),
      'count', v_orphan_count
    );
  END IF;

  SELECT COUNT(*) INTO v_pending_count
  FROM payments
  WHERE cash_register_id = p_cash_register_id AND status = 'pending';

  IF v_pending_count > 0 THEN
    v_warnings := v_warnings || jsonb_build_object(
      'type', 'pending_payments',
      'severity', 'warn',
      'message', format('%s pagos pendientes en esta caja', v_pending_count),
      'count', v_pending_count
    );
  END IF;

  -- Lo vendido en el turno: por categoría y, dentro, por producto (órdenes con un pago cobrado en esta caja).
  SELECT COALESCE(jsonb_agg(
           jsonb_build_object('category', cat, 'qty', qty, 'amount', amt, 'items', items)
           ORDER BY qty DESC, cat
         ), '[]'::jsonb)
  INTO v_products
  FROM (
    SELECT cat, SUM(q) AS qty, SUM(a) AS amt,
           jsonb_agg(jsonb_build_object('name', name, 'qty', q, 'amount', a) ORDER BY q DESC, name) AS items
    FROM (
      SELECT COALESCE(c.name, 'Otros') AS cat, oi.name_snapshot AS name,
             SUM(oi.quantity)::integer AS q, SUM(oi.quantity * oi.price_snapshot) AS a
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id AND o.deleted_at IS NULL AND o.status <> 'CANCELLED'
      LEFT JOIN products p ON p.id = oi.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE EXISTS (
        SELECT 1 FROM payments pay
        WHERE pay.order_id = o.id AND pay.cash_register_id = p_cash_register_id AND pay.status = 'paid'
      )
      GROUP BY 1, 2
    ) t
    GROUP BY cat
  ) g;

  -- Consumo del personal del turno.
  SELECT jsonb_build_object(
           'qty', COALESCE(SUM(q), 0),
           'amount', COALESCE(SUM(a), 0),
           'items', COALESCE(jsonb_agg(jsonb_build_object('name', name, 'qty', q, 'amount', a, 'for', who) ORDER BY q DESC, name), '[]'::jsonb)
         )
  INTO v_staff
  FROM (
    SELECT name_snapshot AS name, SUM(quantity)::integer AS q, SUM(quantity * price_snapshot) AS a,
           NULLIF(string_agg(DISTINCT NULLIF(btrim(for_name), ''), ', '), '') AS who
    FROM staff_meals
    WHERE cash_register_id = p_cash_register_id AND deleted_at IS NULL
    GROUP BY name_snapshot
  ) s;

  RETURN jsonb_build_object(
    'version', 2,
    'generated_at', NOW(),
    'register_id', p_cash_register_id,
    'period', jsonb_build_object('opened_at', v_register.opened_at, 'closed_at', v_register.closed_at),
    'totals', jsonb_build_object(
        'sales_by_method', COALESCE(v_sales_by_method, '{}'::jsonb),
        'cash_in', v_cash_in,
        'cash_out', v_cash_out,
        'payroll_out', v_payroll_out,
        'refunds_by_method', COALESCE(v_refunds_by_method, '{}'::jsonb),
        'voids_by_method', COALESCE(v_voids_by_method, '{}'::jsonb)
    ),
    'sales_total', v_sales_total,
    'orders_count', v_orders_count,
    'products', v_products,
    'staff_meals', v_staff,
    'expected_cash', v_expected_cash,
    'start_amount', v_register.opening_amount,
    'warnings', v_warnings
  );
END;
$function$;

NOTIFY pgrst, 'reload schema';
COMMIT;
