-- Reversa de hardening.sql. Deja funciones, políticas y permisos como los crean las migraciones del repo.
-- ADVERTENCIA: reabre los huecos de seguridad. Primero vuelve a la app anterior: la nueva no funciona sin esto.
-- Se eliminan las columnas calculadas (orders.paid_total/is_paid/items_added_at y
-- order_items.created_at/inventory_deducted_at) para que una nueva aplicación las recalcule desde cero.
-- No se pierde información de ventas. products.price_changed_at y el permiso order:discount se conservan.
-- Los usuarios desactivados quedan 'disabled', pero la base original vuelve a dejarles leer por API.
-- Antes de aplicar hardening.sql en producción, guarda las definiciones reales con pg_dump --schema-only.
BEGIN;
DROP TRIGGER IF EXISTS b_guard_order ON orders;
DROP TRIGGER IF EXISTS c_order_invariants ON orders;
DROP TRIGGER IF EXISTS b_guard_item ON order_items;
DROP TRIGGER IF EXISTS order_items_recalc ON order_items;
DROP TRIGGER IF EXISTS b_guard_payment ON payments;
DROP TRIGGER IF EXISTS a_sync_paid_total ON payments;
DROP TRIGGER IF EXISTS b_guard_movement ON inventory_movements;
DROP TRIGGER IF EXISTS products_price_change ON products;
DROP TRIGGER IF EXISTS b_guard_disabled_signup ON business_memberships;
DROP POLICY IF EXISTS active_member_only ON subscriptions;

DO $$
DECLARE p record;
BEGIN
  FOR p IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND policyname IN ('role_insert','role_update','role_delete')
  LOOP EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename); END LOOP;
END $$;
ALTER TABLE folio_sequences DISABLE ROW LEVEL SECURITY;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon;

ALTER TABLE orders DROP COLUMN IF EXISTS is_paid, DROP COLUMN IF EXISTS paid_total, DROP COLUMN IF EXISTS items_added_at;
ALTER TABLE order_items DROP COLUMN IF EXISTS inventory_deducted_at, DROP COLUMN IF EXISTS created_at;

-- Funciones originales
CREATE OR REPLACE FUNCTION public.active_business_ids_for_user()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
AS $function$
  SELECT bm.business_id
  FROM business_memberships bm
  JOIN businesses b ON b.id = bm.business_id
  WHERE bm.user_id = auth.uid()
    AND b.deleted_at IS NULL;
$function$
;
CREATE OR REPLACE FUNCTION public.auto_deduct_inventory_on_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  r RECORD;
  v_new_stock numeric;
  v_movement_id uuid;
  v_order_folio text;
BEGIN
  IF NEW.status != 'paid' THEN
    RETURN NEW;
  END IF;

  -- El inventario de una orden se descuenta UNA sola vez, sin importar
  -- cuántos pagos parciales (abonos) termine teniendo esa orden — por eso
  -- este guard se revisa por ORDEN (vía los pagos ya existentes de esa
  -- orden), no solo por este pago puntual (NEW.id siempre es nuevo en un
  -- INSERT, así que revisar solo NEW.id nunca evitaba el doble descuento).
  IF EXISTS (
    SELECT 1
    FROM inventory_movements im
    JOIN payments p ON p.id = im.ref_entity_id
    WHERE p.order_id = NEW.order_id
      AND im.type = 'auto_sale'
      AND im.deleted_at IS NULL
  ) THEN
    RETURN NEW;
  END IF;

  SELECT folio INTO v_order_folio FROM orders WHERE id = NEW.order_id;

  FOR r IN
    SELECT
      oi.quantity,
      p.inventory_item_id,
      p.name AS product_name
    FROM order_items oi
    JOIN products p ON p.id = oi.product_id
    JOIN inventory_items ii ON ii.id = p.inventory_item_id
    WHERE oi.order_id = NEW.order_id
      AND p.inventory_item_id IS NOT NULL
      AND ii.track_mode = 'auto'
      AND ii.deleted_at IS NULL
  LOOP
    PERFORM 1 FROM inventory_items WHERE id = r.inventory_item_id FOR UPDATE;

    UPDATE inventory_items
    SET stock_current = stock_current - r.quantity
    WHERE id = r.inventory_item_id
    RETURNING stock_current INTO v_new_stock;

    INSERT INTO inventory_movements (
      item_id, business_id, type, delta, ref_entity_id, reason, created_by
    ) VALUES (
      r.inventory_item_id, NEW.business_id, 'auto_sale',
      -r.quantity, NEW.id,
      'Venta orden ' || COALESCE(v_order_folio, NEW.order_id::text),
      NEW.created_by
    )
    ON CONFLICT DO NOTHING
    RETURNING id INTO v_movement_id;

    IF v_movement_id IS NOT NULL THEN
      INSERT INTO audit_logs (
        business_id, actor_user_id, action, entity, entity_id, metadata
      ) VALUES (
        NEW.business_id, NEW.created_by, 'auto_sale', 'inventory',
        r.inventory_item_id,
        jsonb_build_object(
          'type', 'auto_sale',
          'product', r.product_name,
          'delta', -r.quantity,
          'new_stock', v_new_stock,
          'movement_id', v_movement_id,
          'payment_id', NEW.id,
          'order_id', NEW.order_id,
          'folio', v_order_folio
        )
      );
    END IF;
  END LOOP;

  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.enforce_daily_payment_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  current_count INT;
  max_limit INT;
BEGIN
  IF NEW.status != 'paid' THEN
    RETURN NEW;
  END IF;

  IF NEW.paid_at IS NULL THEN
    NEW.paid_at := now();
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(NEW.business_id::text || '_payments'));

  SELECT COUNT(*) INTO current_count
    FROM payments
    WHERE business_id = NEW.business_id
      AND status = 'paid'
      AND paid_at >= date_trunc('day', now())
      AND deleted_at IS NULL;

  SELECT COALESCE(limits_orders_day, 200) INTO max_limit
    FROM businesses
    WHERE id = NEW.business_id;

  IF current_count >= max_limit THEN
    RAISE EXCEPTION 'Límite diario de ventas alcanzado (% de %)', current_count, max_limit;
  END IF;

  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_next_folio(p_business_id uuid)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
  next_val integer;
BEGIN
  INSERT INTO folio_sequences (business_id, last_folio)
  VALUES (p_business_id, 1)
  ON CONFLICT (business_id) DO UPDATE
  SET last_folio = folio_sequences.last_folio + 1
  RETURNING last_folio INTO next_val;

  RETURN 'GOS-' || LPAD(next_val::text, 6, '0');
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_subscription_status(p_business_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_sub record;
BEGIN
  SELECT
    s.id, s.status, s.trial_end, s.current_period_end,
    s.plan_code_snapshot, s.price_snapshot, s.notes
  INTO v_sub
  FROM subscriptions s
  WHERE s.business_id = p_business_id;

  IF v_sub IS NULL THEN
    RETURN jsonb_build_object('has_subscription', false, 'is_active', false, 'status', 'none');
  END IF;

  IF v_sub.status = 'trialing' AND v_sub.trial_end < now() THEN
    UPDATE subscriptions
    SET status = 'expired', updated_at = now()
    WHERE id = v_sub.id;

    RETURN jsonb_build_object(
      'has_subscription', true,
      'is_active', false,
      'status', 'expired',
      'plan_code', v_sub.plan_code_snapshot,
      'trial_end', v_sub.trial_end,
      'notes', v_sub.notes
    );
  END IF;

  RETURN jsonb_build_object(
    'has_subscription', true,
    'is_active', v_sub.status IN ('trialing', 'active'),
    'status', v_sub.status,
    'plan_code', v_sub.plan_code_snapshot,
    'trial_end', v_sub.trial_end,
    'current_period_end', v_sub.current_period_end,
    'notes', v_sub.notes
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.refund_payment(p_payment_id uuid, p_refund_reason text, p_user_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_payment record;
  v_order record;
  v_current_cash_register uuid;
  v_actor_user_id uuid;
  v_role text;
BEGIN
  v_actor_user_id := auth.uid();
  IF v_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_payment FROM payments WHERE id = p_payment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found';
  END IF;

  SELECT role INTO v_role
  FROM business_memberships
  WHERE business_id = v_payment.business_id AND user_id = v_actor_user_id AND status = 'active';

  IF v_role IS NULL OR NOT business_role_can(v_payment.business_id, v_role, 'payment:refund') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Un administrador de una sucursal solo opera en la suya.
  IF v_payment.branch_id NOT IN (SELECT accessible_branch_ids_for_user()) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF v_payment.status != 'paid' THEN
    RAISE EXCEPTION 'Only paid payments can be refunded. Current status: %', v_payment.status;
  END IF;

  SELECT id INTO v_current_cash_register
  FROM cash_registers
  WHERE id = v_payment.cash_register_id
    AND status = 'open'
    AND deleted_at IS NULL;

  IF v_current_cash_register IS NOT NULL AND v_current_cash_register = v_payment.cash_register_id THEN
    RAISE EXCEPTION 'Cannot refund payment from current open cash register. Use void instead.';
  END IF;

  UPDATE payments
  SET
    status = 'refunded',
    refund_reason = p_refund_reason,
    refunded_at = NOW(),
    updated_at = NOW()
  WHERE id = p_payment_id;

  SELECT * INTO v_order FROM orders WHERE id = v_payment.order_id;

  UPDATE orders
  SET
    status = 'CANCELLED',
    updated_at = NOW()
  WHERE id = v_payment.order_id;

  INSERT INTO audit_logs (
    business_id, actor_user_id, action, entity, entity_id, metadata
  ) VALUES (
    v_payment.business_id,
    v_actor_user_id,
    'refund',
    'payment',
    p_payment_id,
    jsonb_build_object(
      'reason', p_refund_reason,
      'order_id', v_payment.order_id,
      'folio', v_order.folio,
      'amount', v_payment.amount,
      'method', v_payment.method
    )
  );

  RETURN json_build_object('success', true, 'folio', v_order.folio);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.reverse_inventory_on_refund_void()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_order_folio text;
  r record;
  v_movement_id uuid;
  v_new_stock numeric;
BEGIN
  IF OLD.status = 'paid' AND NEW.status IN ('refunded', 'void') THEN

    SELECT folio INTO v_order_folio FROM orders WHERE id = NEW.order_id;

    FOR r IN
      SELECT
        oi.id as order_item_id,
        oi.product_id,
        oi.quantity,
        oi.name_snapshot as product_name,
        p.inventory_item_id
      FROM order_items oi
      LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = NEW.order_id
    LOOP
      IF r.inventory_item_id IS NOT NULL THEN
        INSERT INTO inventory_movements (
          business_id, item_id, type, delta, ref_entity_id, reason, created_by
        ) VALUES (
          NEW.business_id, r.inventory_item_id,
          CASE WHEN NEW.status = 'refunded' THEN 'refund' ELSE 'void' END,
          r.quantity, NEW.id,
          format('Reversa %s - %s - Folio: %s',
            CASE WHEN NEW.status = 'refunded' THEN 'Refund' ELSE 'Void' END,
            r.product_name, v_order_folio),
          NEW.created_by
        )
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_movement_id;

        IF v_movement_id IS NOT NULL THEN
          UPDATE inventory_items
          SET stock_current = stock_current + r.quantity
          WHERE id = r.inventory_item_id
          RETURNING stock_current INTO v_new_stock;

          INSERT INTO audit_logs (
            business_id, actor_user_id, action, entity, entity_id, metadata
          ) VALUES (
            NEW.business_id, NEW.created_by,
            CASE WHEN NEW.status = 'refunded' THEN 'refund' ELSE 'void' END,
            'inventory', r.inventory_item_id,
            jsonb_build_object(
              'type', CASE WHEN NEW.status = 'refunded' THEN 'refund' ELSE 'void' END,
              'product', r.product_name,
              'delta', r.quantity,
              'new_stock', v_new_stock,
              'movement_id', v_movement_id,
              'payment_id', NEW.id,
              'order_id', NEW.order_id,
              'folio', v_order_folio,
              'reason', CASE WHEN NEW.status = 'refunded' THEN NEW.refund_reason ELSE NEW.void_reason END
            )
          );
        END IF;
      END IF;
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.set_permission_override(p_business_id uuid, p_permission text, p_roles text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_user_id uuid;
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

  IF p_permission NOT IN ('order:cancel', 'payment:void', 'payment:refund') THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Permiso no configurable: ' || coalesce(p_permission, 'null'));
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(p_roles) r WHERE r NOT IN ('CASHIER', 'KITCHEN', 'INVENTORY')) THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Rol no asignable en overrides');
  END IF;

  UPDATE businesses
  SET permission_overrides = jsonb_set(permission_overrides, ARRAY[p_permission], to_jsonb(p_roles))
  WHERE id = p_business_id;

  RETURN jsonb_build_object('success', true, 'code', 'PERMISSION_UPDATED', 'permission', p_permission, 'roles', p_roles);

EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNKNOWN', 'message', SQLERRM);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.void_payment(p_payment_id uuid, p_void_reason text, p_user_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_payment record;
  v_order record;
  v_current_cash_register uuid;
  v_actor_user_id uuid;
  v_role text;
BEGIN
  v_actor_user_id := auth.uid();
  IF v_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_payment FROM payments WHERE id = p_payment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment not found';
  END IF;

  SELECT role INTO v_role
  FROM business_memberships
  WHERE business_id = v_payment.business_id AND user_id = v_actor_user_id AND status = 'active';

  IF v_role IS NULL OR NOT business_role_can(v_payment.business_id, v_role, 'payment:void') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Un administrador de una sucursal solo opera en la suya.
  IF v_payment.branch_id NOT IN (SELECT accessible_branch_ids_for_user()) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF v_payment.status != 'paid' THEN
    RAISE EXCEPTION 'Only paid payments can be voided. Current status: %', v_payment.status;
  END IF;

  SELECT id INTO v_current_cash_register
  FROM cash_registers
  WHERE id = v_payment.cash_register_id
    AND status = 'open'
    AND deleted_at IS NULL;

  IF v_current_cash_register IS NULL THEN
    RAISE EXCEPTION 'No open cash register found. Use refund instead.';
  END IF;

  IF v_current_cash_register != v_payment.cash_register_id THEN
    RAISE EXCEPTION 'Can only void payments from current open cash register. Use refund instead.';
  END IF;

  UPDATE payments
  SET
    status = 'void',
    void_reason = p_void_reason,
    voided_at = NOW(),
    updated_at = NOW()
  WHERE id = p_payment_id;

  SELECT * INTO v_order FROM orders WHERE id = v_payment.order_id;

  UPDATE orders
  SET
    status = 'CANCELLED',
    updated_at = NOW()
  WHERE id = v_payment.order_id;

  INSERT INTO audit_logs (
    business_id, actor_user_id, action, entity, entity_id, metadata
  ) VALUES (
    v_payment.business_id,
    v_actor_user_id,
    'void',
    'payment',
    p_payment_id,
    jsonb_build_object(
      'reason', p_void_reason,
      'order_id', v_payment.order_id,
      'folio', v_order.folio,
      'amount', v_payment.amount,
      'method', v_payment.method
    )
  );

  RETURN json_build_object('success', true, 'folio', v_order.folio);
END;
$function$
;

DROP FUNCTION IF EXISTS public.pos_create_order(jsonb, jsonb, jsonb);
DROP FUNCTION IF EXISTS public.pos_reverse_payment(uuid, text, text);
DROP FUNCTION IF EXISTS public.pos_deduct_inventory(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.guard_order_write();
DROP FUNCTION IF EXISTS public.order_invariants();
DROP FUNCTION IF EXISTS public.guard_order_item();
DROP FUNCTION IF EXISTS public.order_items_after_insert();
DROP FUNCTION IF EXISTS public.guard_payment();
DROP FUNCTION IF EXISTS public.sync_order_paid_total();
DROP FUNCTION IF EXISTS public.guard_inventory_movement();
DROP FUNCTION IF EXISTS public.products_mark_price_change();
DROP FUNCTION IF EXISTS public.pos_role(uuid);
DROP FUNCTION IF EXISTS public.my_access_status();
DROP FUNCTION IF EXISTS public.guard_disabled_signup();

CREATE OR REPLACE FUNCTION public.enforce_user_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  current_count INT;
  max_limit INT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.business_id::text || '_users'));

  SELECT COUNT(*) INTO current_count
    FROM business_memberships
    WHERE business_id = NEW.business_id
      AND deleted_at IS NULL;

  SELECT COALESCE(limits_users, 3) INTO max_limit
    FROM businesses
    WHERE id = NEW.business_id;

  IF current_count >= max_limit THEN
    RAISE EXCEPTION 'Límite de usuarios alcanzado (% de %)', current_count, max_limit;
  END IF;

  RETURN NEW;
END;
$function$
;

-- Políticas de membresías
DROP POLICY IF EXISTS memberships_insert ON public.business_memberships;
CREATE POLICY memberships_insert ON public.business_memberships FOR INSERT TO public WITH CHECK (((user_id = auth.uid()) OR (business_id IN ( SELECT business_memberships_1.business_id
   FROM business_memberships business_memberships_1
  WHERE ((business_memberships_1.user_id = auth.uid()) AND (business_memberships_1.role = 'OWNER'::text))))));
DROP POLICY IF EXISTS memberships_update ON public.business_memberships;
CREATE POLICY memberships_update ON public.business_memberships FOR UPDATE TO public USING ((business_id IN ( SELECT business_memberships_1.business_id
   FROM business_memberships business_memberships_1
  WHERE ((business_memberships_1.user_id = auth.uid()) AND (business_memberships_1.role = 'OWNER'::text)))));
DROP POLICY IF EXISTS memberships_delete ON public.business_memberships;
CREATE POLICY memberships_delete ON public.business_memberships FOR DELETE TO public USING ((business_id IN ( SELECT business_memberships_1.business_id
   FROM business_memberships business_memberships_1
  WHERE ((business_memberships_1.user_id = auth.uid()) AND (business_memberships_1.role = 'OWNER'::text)))));

-- Permisos originales
REVOKE EXECUTE ON FUNCTION public.accessible_branch_ids_for_user() FROM anon;
GRANT DELETE, INSERT, SELECT, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.customers TO authenticated;
GRANT DELETE, TRIGGER, REFERENCES, TRUNCATE, UPDATE, SELECT, INSERT ON public.subscriptions TO authenticated;
GRANT DELETE, TRUNCATE, TRIGGER, INSERT, REFERENCES, SELECT, UPDATE ON public.branches TO anon;
GRANT INSERT, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT, TRIGGER ON public.customer_addresses TO anon;
GRANT INSERT, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT, TRIGGER ON public.print_settings TO anon;
GRANT INSERT, SELECT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE ON public.cash_movements TO authenticated;
GRANT INSERT, SELECT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE ON public.order_items TO authenticated;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.cash_movements TO anon;
GRANT INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.wa_settings TO anon;
GRANT INSERT, SELECT, UPDATE, TRIGGER, DELETE, TRUNCATE, REFERENCES ON public.customer_addresses TO authenticated;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.business_memberships TO anon;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.categories TO anon;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.expenses TO anon;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.inventory_items TO authenticated;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.inventory_movements TO anon;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.print_agents TO anon;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.print_settings TO authenticated;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.product_recipes TO anon;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.products TO anon;
GRANT INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT ON public.staff_meals TO authenticated;
GRANT REFERENCES, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.cash_registers TO anon;
GRANT REFERENCES, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.print_jobs TO authenticated;
GRANT REFERENCES, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, TRIGGER ON public.profiles TO authenticated;
GRANT REFERENCES, INSERT, SELECT, UPDATE, TRIGGER, DELETE, TRUNCATE ON public.cash_registers TO authenticated;
GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.audit_logs TO anon;
GRANT REFERENCES, TRIGGER, TRUNCATE, DELETE, UPDATE, SELECT, INSERT ON public.product_extras TO authenticated;
GRANT REFERENCES, UPDATE, INSERT, DELETE, SELECT, TRUNCATE, TRIGGER ON public.subscriptions TO anon;
GRANT SELECT ON public.wa_orders TO authenticated;
GRANT SELECT, DELETE, TRUNCATE, INSERT, REFERENCES, TRIGGER, UPDATE ON public.orders TO anon;
GRANT SELECT, INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE ON public.orders TO authenticated;
GRANT SELECT, TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, INSERT ON public.plans TO authenticated;
GRANT SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, INSERT ON public.business_memberships TO authenticated;
GRANT SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, INSERT ON public.businesses TO anon;
GRANT SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, INSERT ON public.profiles TO anon;
GRANT SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, INSERT ON public.staff_meals TO anon;
GRANT TRIGGER, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES ON public.categories TO authenticated;
GRANT TRIGGER, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES ON public.order_items TO anon;
GRANT TRIGGER, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES ON public.payments TO anon;
GRANT TRIGGER, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES ON public.print_agents TO authenticated;
GRANT TRIGGER, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES ON public.product_recipes TO authenticated;
GRANT TRIGGER, INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES ON public.products TO authenticated;
GRANT TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT, INSERT ON public.businesses TO authenticated;
GRANT TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT, INSERT ON public.expenses TO authenticated;
GRANT TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT, INSERT ON public.inventory_movements TO authenticated;
GRANT TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT, INSERT ON public.wa_outbox TO authenticated;
GRANT TRIGGER, REFERENCES, TRUNCATE, DELETE, UPDATE, SELECT, INSERT ON public.wa_settings TO authenticated;
-- Planes y límite de intentos.
DROP FUNCTION IF EXISTS public.rate_limit(text[], integer, boolean);
DROP TABLE IF EXISTS public.rate_limit_hits;
CREATE OR REPLACE FUNCTION change_business_plan(
  p_business_id uuid,
  p_plan_slug text,
  p_notes text DEFAULT NULL
)
RETURNS jsonb AS $$
DECLARE
  v_user_id uuid;
  v_plan record;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_ERROR', 'message', 'No autenticado');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM business_memberships
    WHERE business_id = p_business_id AND user_id = v_user_id AND role = 'OWNER'
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'No eres dueño de este negocio');
  END IF;

  SELECT id, slug, price, billing_interval INTO v_plan
  FROM plans
  WHERE slug = p_plan_slug AND active = true;

  IF v_plan IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Plan no encontrado: ' || coalesce(p_plan_slug, 'null'));
  END IF;

  UPDATE subscriptions SET
    plan_id = v_plan.id,
    status = 'active',
    plan_code_snapshot = v_plan.slug,
    price_snapshot = v_plan.price,
    billing_interval = v_plan.billing_interval,
    current_period_start = now(),
    current_period_end = CASE
      WHEN v_plan.billing_interval = 'monthly' THEN now() + interval '1 month'
      WHEN v_plan.billing_interval = 'annual' THEN now() + interval '1 year'
      ELSE now() + interval '1 month'
    END,
    trial_end = NULL,
    assigned_by = v_user_id,
    notes = p_notes,
    updated_at = now()
  WHERE business_id = p_business_id;

  PERFORM apply_plan_limits_to_business(p_business_id, v_plan.id);

  RETURN jsonb_build_object('success', true, 'code', 'PLAN_CHANGED', 'message', 'Plan actualizado a ' || v_plan.slug, 'plan_code', v_plan.slug);

EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNKNOWN', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT TRUNCATE, INSERT, SELECT, UPDATE, DELETE, REFERENCES, TRIGGER ON public.inventory_items TO anon;
GRANT TRUNCATE, INSERT, SELECT, UPDATE, DELETE, REFERENCES, TRIGGER ON public.plans TO anon;
GRANT TRUNCATE, TRIGGER, INSERT, SELECT, UPDATE, DELETE, REFERENCES ON public.product_extras TO anon;
GRANT TRUNCATE, TRIGGER, REFERENCES, DELETE, UPDATE, SELECT, INSERT ON public.branches TO authenticated;
GRANT TRUNCATE, TRIGGER, REFERENCES, DELETE, UPDATE, SELECT, INSERT ON public.wa_outbox TO anon;
GRANT TRUNCATE, TRIGGER, REFERENCES, SELECT ON public.audit_logs TO authenticated;
GRANT TRUNCATE, UPDATE, DELETE, SELECT, REFERENCES, TRIGGER, INSERT ON public.payments TO authenticated;
GRANT TRUNCATE, UPDATE, SELECT, INSERT, REFERENCES, TRIGGER, DELETE ON public.customers TO anon;
GRANT UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, SELECT, INSERT ON public.folio_sequences TO authenticated;
GRANT UPDATE, INSERT, SELECT, TRIGGER, REFERENCES, TRUNCATE, DELETE ON public.admin_users TO anon;
GRANT UPDATE, SELECT, INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE ON public.folio_sequences TO anon;
GRANT UPDATE, SELECT, INSERT, TRIGGER, REFERENCES, TRUNCATE, DELETE ON public.print_jobs TO anon;
GRANT UPDATE, TRUNCATE, SELECT, INSERT, REFERENCES, TRIGGER, DELETE ON public.admin_users TO authenticated;
GRANT EXECUTE ON FUNCTION public.accessible_branch_ids_for_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.active_business_ids_for_user() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_assign_plan(p_business_id uuid, p_plan_slug text, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_scheduled_change(p_business_id uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_business(p_business_id uuid, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_extend_trial(p_business_id uuid, p_days integer, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_business_detail(p_business_id uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_businesses(p_include_deleted boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_restore_business(p_business_id uuid, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_schedule_plan_change(p_business_id uuid, p_plan_slug text, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_suspend_business(p_business_id uuid, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unassign_plan(p_business_id uuid, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_unsuspend_business(p_business_id uuid, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_inventory_movement(p_item_id uuid, p_business_id uuid, p_type text, p_delta numeric, p_reason text, p_actor_user_id uuid, p_ref_order_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.auto_deduct_inventory_on_payment() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.business_role_can(p_business_id uuid, p_role text, p_permission text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order(p_order_id uuid, p_cancel_reason text, p_user_id uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_business_plan(p_business_id uuid, p_plan_slug text, p_notes text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_cash_register_open() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_order_close_requires_payment() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_refund_void_requires_paid() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.close_cash_register(p_cash_register_id uuid, p_counted_cash numeric, p_keep_float_amount numeric, p_closing_notes text, p_count_breakdown jsonb, p_payroll_amount numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_branch(p_business_id uuid, p_name text, p_print_enabled boolean, p_whatsapp_orders boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_business_and_owner_membership(p_name text, p_type text, p_operation_mode text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_default_branch() TO authenticated;
GRANT EXECUTE ON FUNCTION public.default_branch_id(p_business_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_daily_payment_limit() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_product_limit() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_user_limit() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_cash_register_summary(p_cash_register_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_next_folio(p_business_id uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_sales_report(p_business_id uuid, p_from date, p_to date, p_branch_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_shift_extras(p_cash_register_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_subscription_status(p_business_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_user_blocked() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.orders_clear_wa_late() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_payment(p_payment_id uuid, p_refund_reason text, p_user_id uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_inventory_on_refund_void() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_card_fee(p_business_id uuid, p_percent numeric, p_vat_percent numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_dine_in_enabled(p_business_id uuid, p_enabled boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_kitchen_enabled(p_business_id uuid, p_enabled boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_permission_override(p_business_id uuid, p_permission text, p_roles text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_row_branch() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_web_menu(p_business_id uuid, p_enabled boolean, p_slug text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_meal_inventory() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_branch(p_branch_id uuid, p_name text, p_active boolean, p_print_enabled boolean, p_whatsapp_orders boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_updated_at() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_customer_from_order() TO authenticated;
GRANT EXECUTE ON FUNCTION public.void_payment(p_payment_id uuid, p_void_reason text, p_user_id uuid) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
