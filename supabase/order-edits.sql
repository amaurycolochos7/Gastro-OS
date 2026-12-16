-- ============================================================================
-- order-edits.sql — modificar un pedido abierto o pagado.
--
-- Quitar, cambiar o agregar productos, devolver la diferencia (devolución parcial)
-- y cancelar un pedido pagado, todo en una sola operación que se puede reenviar.
-- Una devolución es un pago NEGATIVO: caja, reportes, saldo y ticket cuadran solos.
--
-- Se aplica DESPUÉS de food-truck.sql y ANTES de desplegar la app que lo usa. Repetible.
-- Si se vuelve a aplicar hardening.sql o food-truck.sql, hay que aplicar este otra vez.
-- Reversa: supabase/order-edits-rollback.sql
-- ============================================================================
BEGIN;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_amount_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_amount_check CHECK (amount <> 0);
-- Descuento en porcentaje: se vuelve a calcular al cambiar el pedido (null = importe fijo).
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS discount_percent numeric(5,2) CHECK (discount_percent > 0 AND discount_percent <= 100);

-- ── 1. Historial de cambios (la comanda muestra qué se agregó y qué ya no) ──
CREATE TABLE IF NOT EXISTS public.order_edits (
  id uuid PRIMARY KEY,                       -- lo genera el dispositivo: reenviar no duplica
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  added jsonb NOT NULL DEFAULT '[]'::jsonb,
  removed jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_before numeric NOT NULL,
  total_after numeric NOT NULL,
  refunded numeric NOT NULL DEFAULT 0,
  reason text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_order_edits_order ON public.order_edits (order_id, created_at);
ALTER TABLE public.order_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_edits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.order_edits TO authenticated;
GRANT ALL ON public.order_edits TO service_role;
DROP POLICY IF EXISTS order_edits_select ON public.order_edits;
CREATE POLICY order_edits_select ON public.order_edits FOR SELECT TO authenticated
  USING (business_id IN (SELECT public.active_business_ids_for_user())
         AND EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id));

-- ── 2. Las devoluciones (pago negativo) no cuentan como venta nueva ─────────
CREATE OR REPLACE FUNCTION public.auto_deduct_inventory_on_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'paid' AND NEW.amount > 0 THEN PERFORM pos_deduct_inventory(NEW.order_id, NEW.id, NEW.created_by); END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_daily_payment_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_count int;
  max_limit int;
BEGIN
  IF NEW.status != 'paid' OR NEW.amount < 0 OR EXISTS (SELECT 1 FROM payments WHERE id = NEW.id) THEN RETURN NEW; END IF;
  IF NEW.paid_at IS NULL THEN NEW.paid_at := now(); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.business_id::text || '_payments'));
  SELECT count(*) INTO current_count FROM payments
   WHERE business_id = NEW.business_id AND status = 'paid' AND amount > 0 AND deleted_at IS NULL
     AND paid_at >= (date_trunc('day', now() AT TIME ZONE 'America/Mexico_City') AT TIME ZONE 'America/Mexico_City');
  SELECT coalesce(limits_orders_day, 200) INTO max_limit FROM businesses WHERE id = NEW.business_id;
  IF current_count >= max_limit THEN
    RAISE EXCEPTION 'Límite diario de ventas alcanzado (% de %)', current_count, max_limit;
  END IF;
  RETURN NEW;
END $$;

-- Cancelar exige que no quede dinero del cliente (antes: que no hubiera ningún pago).
CREATE OR REPLACE FUNCTION public.order_invariants()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.status = 'CANCELLED' AND NEW.status <> 'CANCELLED' THEN
    RAISE EXCEPTION 'Una orden cancelada no se puede reactivar';
  END IF;
  IF NEW.status = 'CANCELLED' AND OLD.status <> 'CANCELLED'
     AND (SELECT coalesce(sum(amount), 0) FROM payments WHERE order_id = NEW.id AND status = 'paid' AND deleted_at IS NULL) > 0.005
     -- El cliente no recogió y alguien con permiso decidió conservar el dinero (solo pos_edit_order lo marca).
     AND coalesce(current_setting('gos.keep_money', true), '') <> NEW.id::text THEN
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

-- ── 3. Inventario al anular todo: descuenta lo que los cambios ya regresaron ─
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
    SELECT im.item_id, -sum(im.delta) AS qty, (array_agg(im.ref_entity_id ORDER BY im.created_at))[1] AS ref
      FROM inventory_movements im
     WHERE im.deleted_at IS NULL
       AND ((im.type = 'auto_sale' AND im.ref_entity_id IN (
               SELECT id FROM payments WHERE order_id = NEW.order_id
               UNION ALL SELECT id FROM order_edits WHERE order_id = NEW.order_id))
         OR (im.type = 'void' AND im.ref_entity_id IN (SELECT id FROM order_edits WHERE order_id = NEW.order_id)))
     GROUP BY im.item_id
    HAVING -sum(im.delta) > 0
     ORDER BY im.item_id
  LOOP
    v_movement := NULL;
    INSERT INTO inventory_movements (business_id, item_id, type, delta, ref_entity_id, reason, created_by)
    VALUES (NEW.business_id, r.item_id, v_type, r.qty, r.ref, format('Reversa %s - Folio: %s', v_type, v_folio), NEW.created_by)
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_movement;
    IF v_movement IS NOT NULL THEN
      UPDATE inventory_items SET stock_current = stock_current + r.qty WHERE id = r.item_id RETURNING stock_current INTO v_stock;
      INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
      VALUES (NEW.business_id, NEW.created_by, v_type, 'inventory', r.item_id,
        jsonb_build_object('type', v_type, 'delta', r.qty, 'new_stock', v_stock, 'movement_id', v_movement,
                           'payment_id', NEW.id, 'order_id', NEW.order_id, 'folio', v_folio));
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

-- ── 4. Anular / reembolsar un pago completo, con devoluciones de por medio ──
CREATE OR REPLACE FUNCTION public.pos_reverse_payment(p_payment_id uuid, p_reason text, p_kind text)
RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_payment record;
  v_order record;
  v_role text;
  v_open boolean;
  v_rest numeric;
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
  IF v_payment.amount < 0 THEN RAISE EXCEPTION 'Una devolución no se puede anular'; END IF;
  SELECT coalesce(sum(amount), 0) INTO v_rest FROM payments
   WHERE order_id = v_payment.order_id AND id <> p_payment_id AND status = 'paid' AND deleted_at IS NULL;
  IF v_rest < -0.005 THEN
    RAISE EXCEPTION 'Este pedido ya tiene devoluciones: usa «Cancelar pedido» para devolver lo que queda';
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
    UPDATE orders SET status = CASE status WHEN 'PAID' THEN 'OPEN' WHEN 'CLOSED' THEN 'DELIVERED' ELSE status END, updated_at = now()
     WHERE id = v_payment.order_id AND NOT is_paid;
  END IF;

  INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
  VALUES (v_payment.business_id, auth.uid(), p_kind, 'payment', p_payment_id,
    jsonb_build_object('reason', p_reason, 'order_id', v_payment.order_id, 'folio', v_order.folio,
                       'amount', v_payment.amount, 'method', v_payment.method));
  RETURN json_build_object('success', true, 'folio', v_order.folio);
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_reverse_payment(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- ── 5. Modificar un pedido ──────────────────────────────────────────────────
-- p_edit: { id, order_id, base:{item_id:cantidad}, add:[renglones], remove:[{item_id,quantity}],
--           notes:[{item_id,notes}], refunds:[{id,method,amount,cash_register_id}], cancel:bool,
--           keep_money:bool, reason }
-- «base» es lo que veía quien hizo el cambio: si otro equipo movió los renglones, no se pisa.
-- Lo quitado de un pedido ya preparado es merma (no vuelve al inventario).
-- Los totales siempre los calcula la base. Todo o nada.
CREATE OR REPLACE FUNCTION public.pos_edit_order(p_edit jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id uuid := (p_edit->>'id')::uuid;
  v_cancel boolean := coalesce((p_edit->>'cancel')::boolean, false);
  v_keep boolean := coalesce((p_edit->>'keep_money')::boolean, false);
  v_reason text := nullif(btrim(coalesce(p_edit->>'reason', '')), '');
  v_prepared boolean;
  v_disc numeric;
  o record;
  i record;
  x record;
  v_role text;
  v_prepares boolean;
  v_had_sale boolean;
  v_item uuid;
  v_added jsonb := '[]'::jsonb;
  v_removed jsonb := '[]'::jsonb;
  v_sub numeric;
  v_total numeric;
  v_paid numeric;
  v_back numeric;
  v_given numeric := 0;
  v_stock numeric;
  v_status text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Cambio incompleto'; END IF;
  SELECT * INTO o FROM orders WHERE id = (p_edit->>'order_id')::uuid FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada'; END IF;
  v_role := pos_role(o.business_id);
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'ADMIN', 'CASHIER')
     OR o.branch_id NOT IN (SELECT accessible_branch_ids_for_user()) THEN
    RAISE EXCEPTION 'No tienes permiso para modificar pedidos' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM order_edits WHERE id = v_id) THEN
    RETURN jsonb_build_object('duplicate', true);
  END IF;
  IF o.status = 'CANCELLED' THEN RAISE EXCEPTION 'El pedido está cancelado'; END IF;
  -- Uno ya terminado solo se cambia dentro del turno en que se cobró o se hizo.
  IF o.status = 'CLOSED' AND NOT EXISTS (
       SELECT 1 FROM cash_registers c WHERE c.business_id = o.business_id AND c.branch_id = o.branch_id
          AND c.status = 'open' AND c.deleted_at IS NULL
          AND (o.created_at >= c.opened_at OR EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.cash_register_id = c.id))) THEN
    RAISE EXCEPTION 'Ese pedido es de un turno anterior: haz uno nuevo';
  END IF;

  IF v_cancel THEN
    IF NOT business_role_can(o.business_id, v_role, 'order:cancel') THEN
      RAISE EXCEPTION 'No tienes permiso para cancelar pedidos' USING ERRCODE = '42501';
    END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Escribe el motivo de la cancelación'; END IF;
    IF v_keep AND NOT business_role_can(o.business_id, v_role, 'payment:refund') THEN
      RAISE EXCEPTION 'No tienes permiso para decidir qué pasa con el dinero' USING ERRCODE = '42501';
    END IF;
  ELSIF jsonb_array_length(coalesce(p_edit->'remove', '[]'::jsonb)) > 0
        AND o.status IN ('READY', 'DELIVERED', 'CLOSED')
        AND NOT business_role_can(o.business_id, v_role, 'order:cancel') THEN
    RAISE EXCEPTION 'No tienes permiso para quitar productos de un pedido ya preparado' USING ERRCODE = '42501';
  END IF;

  IF NOT v_cancel AND jsonb_array_length(coalesce(p_edit->'remove', '[]'::jsonb)) > 0 AND v_reason IS NULL THEN
    RAISE EXCEPTION 'Escribe el motivo del cambio';
  END IF;
  IF p_edit ? 'base' AND (v_cancel OR jsonb_array_length(coalesce(p_edit->'remove', '[]'::jsonb)) > 0
                                  OR jsonb_array_length(coalesce(p_edit->'notes', '[]'::jsonb)) > 0)
     AND (SELECT coalesce(jsonb_object_agg(id::text, quantity), '{}'::jsonb) FROM order_items WHERE order_id = o.id) <> p_edit->'base' THEN
    RAISE EXCEPTION 'Otro equipo cambió este pedido. Revísalo y vuelve a hacer el cambio';
  END IF;
  v_prepared := o.status IN ('READY', 'DELIVERED', 'CLOSED');

  SELECT o.tracks_prep OR coalesce(b.kitchen_enabled, false) INTO v_prepares FROM businesses b WHERE b.id = o.business_id;
  v_had_sale := EXISTS (SELECT 1 FROM payments WHERE order_id = o.id AND status = 'paid' AND amount > 0 AND deleted_at IS NULL);

  -- Primero lo nuevo (así la orden nunca queda momentáneamente vacía).
  IF NOT v_cancel AND jsonb_array_length(coalesce(p_edit->'add', '[]'::jsonb)) > 0 THEN
    FOR i IN SELECT * FROM jsonb_populate_recordset(NULL::order_items, p_edit->'add') LOOP
      SELECT price, price_changed_at INTO x FROM products WHERE id = i.product_id AND business_id = o.business_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Producto no válido'; END IF;
      IF i.quantity IS NULL OR i.quantity <= 0 THEN RAISE EXCEPTION 'Cantidad inválida'; END IF;
      -- Lo ya pedido conserva su precio aunque la carta haya subido.
      IF i.price_snapshot < least(x.price, coalesce((SELECT min(price_snapshot) FROM order_items WHERE order_id = o.id AND product_id = i.product_id), x.price)) AND (x.price_changed_at IS NULL OR x.price_changed_at < now() - interval '48 hours') THEN
        RAISE EXCEPTION 'El precio de % es menor al de la carta', i.name_snapshot;
      END IF;
      v_added := v_added || jsonb_build_object('id', i.id, 'name', i.name_snapshot, 'quantity', i.quantity, 'notes', i.notes);
    END LOOP;
    INSERT INTO order_items (id, order_id, business_id, product_id, name_snapshot, price_snapshot, quantity, notes)
    SELECT n.id, o.id, o.business_id, n.product_id, n.name_snapshot, n.price_snapshot, n.quantity, n.notes
      FROM jsonb_populate_recordset(NULL::order_items, p_edit->'add') n;
  END IF;

  IF v_cancel THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name_snapshot, 'quantity', t.quantity, 'notes', t.notes,
             'product_id', t.product_id, 'deducted', t.inventory_deducted_at IS NOT NULL)), '[]'::jsonb)
      INTO v_removed FROM order_items t WHERE t.order_id = o.id;
  ELSE
    FOR x IN SELECT (e->>'item_id')::uuid AS item_id, sum((e->>'quantity')::int)::int AS quantity
               FROM jsonb_array_elements(coalesce(p_edit->'remove', '[]'::jsonb)) e GROUP BY 1 LOOP
      SELECT * INTO i FROM order_items WHERE id = x.item_id AND order_id = o.id FOR UPDATE;
      IF NOT FOUND OR x.quantity <= 0 OR x.quantity > i.quantity THEN
        RAISE EXCEPTION 'Otro equipo cambió este pedido. Revísalo y vuelve a hacer el cambio';
      END IF;
      v_removed := v_removed || jsonb_build_object('id', i.id, 'name', i.name_snapshot, 'quantity', x.quantity, 'notes', i.notes,
        'product_id', i.product_id, 'deducted', i.inventory_deducted_at IS NOT NULL);
      IF x.quantity = i.quantity THEN DELETE FROM order_items WHERE id = i.id;
      ELSE UPDATE order_items SET quantity = i.quantity - x.quantity WHERE id = i.id;
      END IF;
    END LOOP;

    UPDATE order_items t SET notes = nullif(btrim(e->>'notes'), '')
      FROM jsonb_array_elements(coalesce(p_edit->'notes', '[]'::jsonb)) e
     WHERE t.id = (e->>'item_id')::uuid AND t.order_id = o.id;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = o.id) THEN
    RAISE EXCEPTION 'El pedido quedaría vacío: cancélalo';
  END IF;

  SELECT coalesce(sum(price_snapshot * quantity), 0) INTO v_sub FROM order_items WHERE order_id = o.id;
  v_disc := CASE WHEN o.discount_percent IS NOT NULL THEN round(v_sub * o.discount_percent / 100, 2)
                 ELSE least(coalesce(o.discount_amount, 0), v_sub) END;
  v_total := greatest(0, v_sub - v_disc);
  SELECT coalesce(sum(amount), 0) INTO v_paid FROM payments WHERE order_id = o.id AND status = 'paid' AND deleted_at IS NULL;
  v_back := CASE WHEN v_cancel AND v_keep THEN 0
                 ELSE round(greatest(0, v_paid - CASE WHEN v_cancel THEN 0 ELSE v_total END), 2) END;

  -- El historial va antes que el inventario: sus movimientos apuntan a él.
  INSERT INTO order_edits (id, business_id, order_id, added, removed, total_before, total_after, refunded, reason, created_by)
  VALUES (v_id, o.business_id, o.id, v_added, v_removed, coalesce(o.total_snapshot, 0), CASE WHEN v_cancel THEN 0 ELSE v_total END, v_back, v_reason, auth.uid());

  -- Inventario: por preparar, lo quitado regresa; ya preparado, queda como merma.
  PERFORM set_config('gos.edit', '1', true);
  FOR x IN
    SELECT p.inventory_item_id AS item_id,
           sum((e->>'quantity')::numeric) FILTER (WHERE (e->>'deducted')::boolean) AS deducted,
           sum((e->>'quantity')::numeric) AS qty
      FROM jsonb_array_elements(v_removed) e
      JOIN products p ON p.id = (e->>'product_id')::uuid
      JOIN inventory_items ii ON ii.id = p.inventory_item_id AND ii.track_mode = 'auto' AND ii.deleted_at IS NULL
     GROUP BY p.inventory_item_id ORDER BY p.inventory_item_id
  LOOP
    v_item := x.item_id;
    IF coalesce(x.deducted, 0) > 0 THEN
      INSERT INTO inventory_movements (business_id, item_id, type, delta, ref_entity_id, reason, created_by)
      VALUES (o.business_id, v_item, 'void', x.deducted, v_id, 'Cambio en orden ' || o.folio, auth.uid());
    END IF;
    IF v_prepared THEN
      INSERT INTO inventory_movements (business_id, item_id, type, delta, ref_entity_id, reason, created_by)
      VALUES (o.business_id, v_item, 'waste', -x.qty, v_id, format('Merma, orden %s: %s', o.folio, coalesce(v_reason, 'sin motivo')), auth.uid());
    END IF;
    UPDATE inventory_items SET stock_current = stock_current + coalesce(x.deducted, 0) - CASE WHEN v_prepared THEN x.qty ELSE 0 END
     WHERE id = v_item RETURNING stock_current INTO v_stock;
  END LOOP;
  -- Lo nuevo sale del inventario aunque no haya que cobrar más.
  IF NOT v_cancel AND v_had_sale THEN PERFORM pos_deduct_inventory(o.id, v_id, auth.uid()); END IF;

  IF v_back > 0.005 THEN
    IF NOT business_role_can(o.business_id, v_role, 'payment:refund') THEN
      RAISE EXCEPTION 'Hay que devolver $% y no tienes permiso para devolver dinero', to_char(v_back, 'FM999990.00') USING ERRCODE = '42501';
    END IF;
    FOR x IN SELECT (e->>'id')::uuid AS id, e->>'method' AS method, (e->>'amount')::numeric AS amount, (e->>'cash_register_id')::uuid AS register
               FROM jsonb_array_elements(coalesce(p_edit->'refunds', '[]'::jsonb)) e LOOP
      IF x.amount IS NULL OR x.amount <= 0 THEN RAISE EXCEPTION 'Devolución inválida'; END IF;
      IF NOT EXISTS (SELECT 1 FROM cash_registers WHERE id = x.register AND business_id = o.business_id
                        AND branch_id = o.branch_id AND status = 'open' AND deleted_at IS NULL) THEN
        RAISE EXCEPTION 'Abre el turno de caja para devolver dinero';
      END IF;
      IF x.method = 'cash' AND x.amount > public.cash_available(x.register) + 0.005 THEN
        RAISE EXCEPTION 'No hay tanto efectivo en la caja';
      END IF;
      INSERT INTO payments (id, order_id, business_id, cash_register_id, amount, method, status, paid_at, created_by, refund_reason)
      VALUES (x.id, o.id, o.business_id, x.register, -x.amount, x.method, 'paid', now(), auth.uid(), coalesce(v_reason, 'Cambio en el pedido'));
      v_given := v_given + x.amount;
    END LOOP;
  END IF;
  IF abs(v_given - CASE WHEN v_back > 0.005 THEN v_back ELSE 0 END) > 0.005
     OR (v_back <= 0.005 AND jsonb_array_length(coalesce(p_edit->'refunds', '[]'::jsonb)) > 0) THEN
    RAISE EXCEPTION 'El pedido cambió: ahora hay que devolver $%', to_char(v_back, 'FM999990.00');
  END IF;

  SELECT status, paid_total INTO x FROM orders WHERE id = o.id;
  v_status := x.status;   -- el alta de productos ya pudo regresarlo a la cocina
  IF v_cancel THEN
    v_status := 'CANCELLED';
  ELSIF v_status = 'CLOSED' THEN
    IF v_prepares AND jsonb_array_length(v_added) > 0 THEN v_status := 'OPEN';
    ELSIF x.paid_total < v_total - 0.005 THEN v_status := 'DELIVERED';
    END IF;
  ELSIF v_status = 'PAID' AND x.paid_total < v_total - 0.005 THEN
    v_status := 'OPEN';
  END IF;

  IF v_cancel AND v_keep THEN PERFORM set_config('gos.keep_money', o.id::text, true); END IF;
  UPDATE orders SET
    subtotal_snapshot = v_sub,
    discount_amount = v_disc,
    total_snapshot = v_total,
    status = v_status,
    cancelled_at = CASE WHEN v_cancel THEN now() ELSE cancelled_at END,
    cancel_reason = CASE WHEN v_cancel THEN v_reason ELSE cancel_reason END,
    updated_at = now()
  WHERE id = o.id;

  INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
  VALUES (o.business_id, auth.uid(), CASE WHEN v_cancel THEN 'order_cancel' ELSE 'order_edit' END, 'order', o.id,
    jsonb_build_object('folio', o.folio, 'added', v_added, 'removed', v_removed, 'total_before', o.total_snapshot,
                       'total_after', v_total, 'refunded', v_back, 'reason', v_reason,
                       'merma', v_prepared, 'kept', CASE WHEN v_cancel AND v_keep THEN v_paid ELSE 0 END));

  RETURN jsonb_build_object('total', v_total, 'refunded', v_back, 'status', v_status);
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_edit_order(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_edit_order(jsonb) TO authenticated, service_role;

-- ── 6. Venta atómica: guarda también el porcentaje de descuento ──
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
                      call_number, tracks_prep, queue_at, discount_percent)
  VALUES (o.id, o.business_id, o.branch_id, v_folio, coalesce(o.status, 'OPEN'), coalesce(o.service_type, 'dine_in'), o.table_number, o.notes,
          o.subtotal_snapshot, coalesce(o.discount_amount, 0), o.discount_reason, o.total_snapshot, coalesce(o.created_by, auth.uid()), coalesce(o.created_at, now()),
          o.customer_name, o.customer_phone, o.delivery_address, o.delivery_reference, o.pay_with, o.wa_late_at,
          o.call_number, coalesce(o.tracks_prep, false), o.queue_at, o.discount_percent);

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

-- ── 7. La merma de un cambio la registra quien vende (solo dentro de pos_edit_order) ──
CREATE OR REPLACE FUNCTION public.guard_inventory_movement()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Los automáticos vienen de pagos; los manuales, de una persona con membresía vigente.
  IF coalesce(auth.role(), '') = 'authenticated' AND pos_role(NEW.business_id) IS NULL THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  IF NEW.type NOT IN ('auto_sale', 'void', 'refund') AND coalesce(current_setting('gos.edit', true), '') <> '1' AND coalesce(auth.role(), '') = 'authenticated'
     AND coalesce(pos_role(NEW.business_id), '') NOT IN ('OWNER', 'ADMIN', 'INVENTORY') THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- ── 8. Anular no descuenta dos veces ──
-- El pago anulado ya no suma en ventas; restarlo otra vez dejaba la caja con faltante.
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
    - COALESCE((v_refunds_by_method->>'cash')::numeric, 0);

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
