-- ============================================================================
-- hardening.sql — seguridad e integridad de ventas, pagos, inventario y caja.
--
-- Se aplica DESPUÉS de todas las migraciones anteriores y ANTES de desplegar la
-- aplicación que usa la RPC pos_create_order. Es repetible (idempotente).
-- Reversa: supabase/hardening-rollback.sql
--
-- Las reglas marcadas "cliente" solo aplican a escrituras directas desde la app
-- (current_user = 'authenticated'); las funciones SECURITY DEFINER y el servidor
-- (service_role) no pasan por ellas.
-- ============================================================================
BEGIN;

-- ── 1. Membresía vigente y roles ────────────────────────────────────────────
-- Un empleado desactivado o borrado deja de ver el negocio.
CREATE OR REPLACE FUNCTION public.active_business_ids_for_user()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT bm.business_id
  FROM business_memberships bm
  JOIN businesses b ON b.id = bm.business_id
  WHERE bm.user_id = auth.uid()
    AND bm.status = 'active'
    AND bm.deleted_at IS NULL
    AND b.deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION public.pos_role(p_business_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT role FROM business_memberships
  WHERE business_id = p_business_id AND user_id = auth.uid()
    AND status = 'active' AND deleted_at IS NULL
  LIMIT 1;
$$;

-- ── 2. Altas de equipo, negocio y folios: solo por servidor o RPC ───────────
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.business_memberships, public.businesses FROM anon, authenticated;
DROP POLICY IF EXISTS memberships_insert ON public.business_memberships;
DROP POLICY IF EXISTS memberships_update ON public.business_memberships;
DROP POLICY IF EXISTS memberships_delete ON public.business_memberships;

ALTER TABLE public.folio_sequences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.folio_sequences FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_next_folio(p_business_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  next_val integer;
BEGIN
  IF coalesce(auth.role(), '') = 'authenticated' AND pos_role(p_business_id) IS NULL THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  INSERT INTO folio_sequences (business_id, last_folio)
  VALUES (p_business_id, 1)
  ON CONFLICT (business_id) DO UPDATE SET last_folio = folio_sequences.last_folio + 1
  RETURNING last_folio INTO next_val;
  RETURN 'GOS-' || LPAD(next_val::text, 6, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.get_subscription_status(p_business_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_sub record;
BEGIN
  IF coalesce(auth.role(), '') = 'authenticated' AND pos_role(p_business_id) IS NULL AND NOT is_admin() THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  SELECT s.id, s.status, s.trial_end, s.current_period_end, s.plan_code_snapshot, s.price_snapshot, s.notes
    INTO v_sub FROM subscriptions s WHERE s.business_id = p_business_id;

  IF v_sub IS NULL THEN
    RETURN jsonb_build_object('has_subscription', false, 'is_active', false, 'status', 'none');
  END IF;

  IF v_sub.status = 'trialing' AND v_sub.trial_end < now() THEN
    UPDATE subscriptions SET status = 'expired', updated_at = now() WHERE id = v_sub.id;
    RETURN jsonb_build_object('has_subscription', true, 'is_active', false, 'status', 'expired',
      'plan_code', v_sub.plan_code_snapshot, 'trial_end', v_sub.trial_end, 'notes', v_sub.notes);
  END IF;

  RETURN jsonb_build_object('has_subscription', true, 'is_active', v_sub.status IN ('trialing', 'active'),
    'status', v_sub.status, 'plan_code', v_sub.plan_code_snapshot, 'trial_end', v_sub.trial_end,
    'current_period_end', v_sub.current_period_end, 'notes', v_sub.notes);
END;
$$;

-- ── 3. Privilegios de tabla y de función ────────────────────────────────────
-- Sin sesión no se toca nada: el menú público y los webhooks usan el servidor.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
-- Excepción: las tablas publicadas en Realtime. El navegador abre el canal antes de presentar la sesión y,
-- sin este permiso, la suscripción falla entera. RLS no le entrega ninguna fila a anon.
GRANT SELECT ON public.orders, public.payments, public.wa_orders TO anon;

DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND has_function_privilege('authenticated', p.oid, 'execute')
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', f.sig);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
  END LOOP;
END $$;

-- Sus políticas llaman a estas funciones: sin EXECUTE, un canal anónimo daría error y Realtime dejaría de
-- entregar a TODOS. Sin sesión devuelven vacío.
GRANT EXECUTE ON FUNCTION public.active_business_ids_for_user(), public.accessible_branch_ids_for_user() TO anon;

-- Escrituras que la app nunca hace directamente.
REVOKE DELETE ON public.orders, public.cash_registers, public.cash_movements, public.staff_meals FROM authenticated;
REVOKE UPDATE, DELETE ON public.order_items, public.payments FROM authenticated;
REVOKE UPDATE ON public.cash_registers, public.cash_movements FROM authenticated;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['expenses','inventory_movements','customers','print_settings','print_agents','print_jobs',
                           'wa_outbox','plans','subscriptions','admin_users','audit_logs','branches']
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM authenticated', t);
    END IF;
  END LOOP;
END $$;

-- Políticas restrictivas por rol (se suman al aislamiento por negocio y sucursal).
DO $$
DECLARE r record; roles text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('products',        'INSERT', '{OWNER,ADMIN}'),
      ('products',        'UPDATE', '{OWNER,ADMIN}'),
      ('products',        'DELETE', '{OWNER,ADMIN}'),
      ('categories',      'INSERT', '{OWNER,ADMIN}'),
      ('categories',      'UPDATE', '{OWNER,ADMIN}'),
      ('categories',      'DELETE', '{OWNER,ADMIN}'),
      ('product_extras',  'INSERT', '{OWNER,ADMIN}'),
      ('product_extras',  'UPDATE', '{OWNER,ADMIN}'),
      ('product_extras',  'DELETE', '{OWNER,ADMIN}'),
      ('wa_settings',     'INSERT', '{OWNER,ADMIN}'),
      ('wa_settings',     'UPDATE', '{OWNER,ADMIN}'),
      ('wa_settings',     'DELETE', '{OWNER,ADMIN}'),
      ('inventory_items', 'INSERT', '{OWNER,ADMIN,INVENTORY}'),
      ('inventory_items', 'UPDATE', '{OWNER,ADMIN,INVENTORY}'),
      ('inventory_items', 'DELETE', '{OWNER,ADMIN,INVENTORY}'),
      ('product_recipes', 'INSERT', '{OWNER,ADMIN,INVENTORY}'),
      ('product_recipes', 'UPDATE', '{OWNER,ADMIN,INVENTORY}'),
      ('product_recipes', 'DELETE', '{OWNER,ADMIN,INVENTORY}'),
      ('orders',          'INSERT', '{OWNER,ADMIN,CASHIER}'),
      ('orders',          'UPDATE', '{OWNER,ADMIN,CASHIER,KITCHEN}'),
      ('order_items',     'INSERT', '{OWNER,ADMIN,CASHIER}'),
      ('payments',        'INSERT', '{OWNER,ADMIN,CASHIER}'),
      ('cash_registers',  'INSERT', '{OWNER,ADMIN,CASHIER}'),
      ('cash_movements',  'INSERT', '{OWNER,ADMIN,CASHIER}'),
      ('staff_meals',     'INSERT', '{OWNER,ADMIN,CASHIER}'),
      ('staff_meals',     'UPDATE', '{OWNER,ADMIN,CASHIER}')
    ) AS x(tbl, cmd, allowed)
  LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    roles := format('public.pos_role(business_id) = ANY (%L::text[])', r.allowed);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'role_' || lower(r.cmd), r.tbl);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated %s',
      'role_' || lower(r.cmd), r.tbl, r.cmd,
      CASE r.cmd WHEN 'INSERT' THEN 'WITH CHECK (' || roles || ')'
                 WHEN 'DELETE' THEN 'USING (' || roles || ')'
                 ELSE 'USING (' || roles || ') WITH CHECK (' || roles || ')' END);
  END LOOP;
END $$;

-- ── 4. Columnas nuevas ──────────────────────────────────────────────────────
-- Pago separado de preparación, marca de productos nuevos y descuento de inventario por renglón.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'paid_total') THEN
    ALTER TABLE orders ADD COLUMN paid_total numeric NOT NULL DEFAULT 0;
    ALTER TABLE orders ADD COLUMN items_added_at timestamptz;
    ALTER TABLE orders DISABLE TRIGGER USER;
    UPDATE orders o SET paid_total = s.total
      FROM (SELECT order_id, sum(amount) AS total FROM payments WHERE status = 'paid' AND deleted_at IS NULL GROUP BY order_id) s
      WHERE s.order_id = o.id;
    ALTER TABLE orders ENABLE TRIGGER USER;
    ALTER TABLE orders ADD COLUMN is_paid boolean GENERATED ALWAYS AS (paid_total >= coalesce(total_snapshot, 0)) STORED;
    CREATE INDEX idx_orders_delivered_unpaid ON orders (business_id, created_at) WHERE status = 'DELIVERED' AND NOT is_paid;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'created_at') THEN
    ALTER TABLE order_items ADD COLUMN created_at timestamptz;          -- los anteriores quedan sin fecha
    ALTER TABLE order_items ALTER COLUMN created_at SET DEFAULT now();
    ALTER TABLE order_items ADD COLUMN inventory_deducted_at timestamptz;
    -- Las órdenes que ya tuvieron un cobro ya descontaron (o nunca lo harán).
    UPDATE order_items i SET inventory_deducted_at = now()
      WHERE EXISTS (SELECT 1 FROM payments p WHERE p.order_id = i.order_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'price_changed_at') THEN
    ALTER TABLE products ADD COLUMN price_changed_at timestamptz;
    -- El descuento pasa a exigir permiso: los negocios que ya existen conservan lo que hacían sus cajeros.
    UPDATE businesses SET permission_overrides = jsonb_set(coalesce(permission_overrides, '{}'::jsonb), '{order:discount}', '["CASHIER"]')
      WHERE NOT coalesce(permission_overrides, '{}'::jsonb) ? 'order:discount';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.products_mark_price_change()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.price IS DISTINCT FROM OLD.price THEN NEW.price_changed_at := now(); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS products_price_change ON products;
CREATE TRIGGER products_price_change BEFORE UPDATE ON products FOR EACH ROW EXECUTE FUNCTION products_mark_price_change();

-- ── 5. Órdenes ──────────────────────────────────────────────────────────────
-- Reglas para escrituras directas de la app.
CREATE OR REPLACE FUNCTION public.guard_order_write()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_role text;
BEGIN
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  v_role := pos_role(NEW.business_id);
  IF v_role IS NULL THEN RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501'; END IF;

  IF coalesce(NEW.discount_amount, 0) < 0 THEN RAISE EXCEPTION 'Descuento inválido'; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('OPEN', 'IN_PREP', 'READY') THEN RAISE EXCEPTION 'Estado inicial no permitido: %', NEW.status; END IF;
    IF coalesce(NEW.discount_amount, 0) > 0 AND NOT business_role_can(NEW.business_id, v_role, 'order:discount') THEN
      RAISE EXCEPTION 'No tienes permiso para aplicar descuentos' USING ERRCODE = '42501';
    END IF;
    -- Sin internet puede subirla otra persona del mismo equipo; si no, queda quien escribe.
    IF NOT EXISTS (SELECT 1 FROM business_memberships WHERE business_id = NEW.business_id AND user_id = NEW.created_by) THEN
      NEW.created_by := auth.uid();
    END IF;
    -- Los importes los calcula la base a partir de los productos.
    NEW.subtotal_snapshot := 0;
    NEW.total_snapshot := 0;
    NEW.paid_total := 0;
    NEW.cancelled_at := NULL;
    RETURN NEW;
  END IF;

  NEW.id := OLD.id; NEW.business_id := OLD.business_id; NEW.branch_id := OLD.branch_id;
  NEW.folio := OLD.folio; NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
  NEW.paid_total := OLD.paid_total;
  NEW.subtotal_snapshot := OLD.subtotal_snapshot;

  IF coalesce(NEW.discount_amount, 0) IS DISTINCT FROM coalesce(OLD.discount_amount, 0) THEN
    IF OLD.status IN ('CANCELLED', 'CLOSED') OR NOT business_role_can(NEW.business_id, v_role, 'order:discount') THEN
      RAISE EXCEPTION 'No tienes permiso para aplicar descuentos' USING ERRCODE = '42501';
    END IF;
    NEW.total_snapshot := greatest(0, coalesce(OLD.subtotal_snapshot, 0) - coalesce(NEW.discount_amount, 0));
  ELSE
    NEW.total_snapshot := OLD.total_snapshot;
  END IF;

  IF v_role = 'KITCHEN' AND (
       NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
       OR NEW.customer_name IS DISTINCT FROM OLD.customer_name
       OR NEW.customer_phone IS DISTINCT FROM OLD.customer_phone
       OR NEW.dispatched_at IS DISTINCT FROM OLD.dispatched_at
       OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('OPEN', 'IN_PREP', 'READY', 'DELIVERED'))) THEN
    RAISE EXCEPTION 'Cocina solo cambia el avance de la comanda' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status = 'CLOSED' THEN RAISE EXCEPTION 'La orden ya está finalizada'; END IF;
    IF NEW.status = 'CANCELLED' AND NOT business_role_can(NEW.business_id, v_role, 'order:cancel') THEN
      RAISE EXCEPTION 'No tienes permiso para cancelar órdenes' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'CLOSED' AND OLD.paid_total < coalesce(NEW.total_snapshot, 0) - 0.01 THEN
      RAISE EXCEPTION 'No se puede finalizar una orden con saldo pendiente';
    END IF;
    -- "Pagada" sin estar cubierta (p. ej. cambió el precio): se ignora el cambio de estado, sigue por cobrar.
    IF NEW.status = 'PAID' AND OLD.paid_total < coalesce(NEW.total_snapshot, 0) - 0.01 THEN
      NEW.status := OLD.status;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Reglas para cualquier escritor.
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

DROP TRIGGER IF EXISTS b_guard_order ON orders;
CREATE TRIGGER b_guard_order BEFORE INSERT OR UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION guard_order_write();
DROP TRIGGER IF EXISTS c_order_invariants ON orders;
CREATE TRIGGER c_order_invariants BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION order_invariants();

-- ── 6. Renglones ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_order_item()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_order record;
  v_product record;
BEGIN
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  -- Reenvío de algo ya guardado (cola sin internet): ON CONFLICT lo descarta.
  IF EXISTS (SELECT 1 FROM order_items WHERE id = NEW.id) THEN RETURN NEW; END IF;

  NEW.inventory_deducted_at := NULL;
  NEW.created_at := now();

  SELECT business_id, status INTO v_order FROM orders WHERE id = NEW.order_id;
  IF NOT FOUND OR v_order.business_id <> NEW.business_id THEN RAISE EXCEPTION 'Orden no encontrada'; END IF;
  IF v_order.status IN ('CANCELLED', 'CLOSED') THEN RAISE EXCEPTION 'La orden ya está cerrada: crea una nueva'; END IF;
  IF NEW.quantity IS NULL OR NEW.quantity <= 0 THEN RAISE EXCEPTION 'Cantidad inválida'; END IF;

  SELECT price, price_changed_at INTO v_product FROM products WHERE id = NEW.product_id AND business_id = NEW.business_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Producto no válido'; END IF;
  -- El precio puede ser mayor (extras). Menor solo si el precio cambió hace poco (ventas hechas sin internet).
  IF NEW.price_snapshot < v_product.price
     AND (v_product.price_changed_at IS NULL OR v_product.price_changed_at < now() - interval '48 hours') THEN
    RAISE EXCEPTION 'El precio de % es menor al de la carta', NEW.name_snapshot;
  END IF;
  IF NEW.price_snapshot < 0 THEN RAISE EXCEPTION 'Precio inválido'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_guard_item ON order_items;
CREATE TRIGGER b_guard_item BEFORE INSERT ON order_items FOR EACH ROW EXECUTE FUNCTION guard_order_item();

-- Totales y "hay productos nuevos".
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
DROP TRIGGER IF EXISTS order_items_recalc ON order_items;
CREATE TRIGGER order_items_recalc AFTER INSERT ON order_items
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION order_items_after_insert();

-- ── 7. Pagos ────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_payment()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_order record;
BEGIN
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM payments WHERE id = NEW.id) THEN RETURN NEW; END IF;

  IF NEW.status <> 'paid' THEN RAISE EXCEPTION 'Estado de pago no permitido'; END IF;
  IF NEW.amount IS NULL OR NEW.amount < 0 THEN RAISE EXCEPTION 'Monto inválido'; END IF;
  IF NOT EXISTS (SELECT 1 FROM business_memberships WHERE business_id = NEW.business_id AND user_id = NEW.created_by) THEN
    NEW.created_by := auth.uid();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cash_registers WHERE id = NEW.cash_register_id AND business_id = NEW.business_id AND status = 'open') THEN
    RAISE EXCEPTION 'Cash register must be open to create a payment';
  END IF;

  -- Bloquea la orden: dos cobros simultáneos se atienden uno detrás de otro.
  SELECT business_id, status, total_snapshot, paid_total INTO v_order FROM orders WHERE id = NEW.order_id FOR NO KEY UPDATE;
  IF NOT FOUND OR v_order.business_id <> NEW.business_id THEN RAISE EXCEPTION 'Orden no encontrada'; END IF;
  IF v_order.status = 'CANCELLED' THEN RAISE EXCEPTION 'La orden está cancelada'; END IF;
  -- La app anterior (pestañas o iPads sin actualizar) manda cobro y productos a la vez: si los productos
  -- aún no llegan no hay saldo contra qué comparar. Con productos, nunca se cobra de más.
  IF NEW.amount > coalesce(v_order.total_snapshot, 0) - v_order.paid_total + 0.01
     AND EXISTS (SELECT 1 FROM order_items WHERE order_id = NEW.order_id) THEN
    RAISE EXCEPTION 'El cobro supera el saldo pendiente de la orden';
  END IF;

  NEW.paid_at := least(coalesce(NEW.paid_at, now()), now());
  NEW.void_reason := NULL; NEW.voided_at := NULL; NEW.refund_reason := NULL; NEW.refunded_at := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_guard_payment ON payments;
CREATE TRIGGER b_guard_payment BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION guard_payment();

CREATE OR REPLACE FUNCTION public.sync_order_paid_total()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order uuid := coalesce(NEW.order_id, OLD.order_id);
BEGIN
  PERFORM 1 FROM orders WHERE id = v_order FOR NO KEY UPDATE;
  UPDATE orders SET
    paid_total = (SELECT coalesce(sum(amount), 0) FROM payments WHERE order_id = v_order AND status = 'paid' AND deleted_at IS NULL),
    updated_at = now()
  WHERE id = v_order;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS a_sync_paid_total ON payments;
CREATE TRIGGER a_sync_paid_total AFTER INSERT OR UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION sync_order_paid_total();

-- Límite diario: por día de México y sin contar reenvíos.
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

-- ── 8. Inventario ───────────────────────────────────────────────────────────
-- Cada renglón se descuenta una vez, en el primer cobro posterior a que se agregó.
CREATE OR REPLACE FUNCTION public.pos_deduct_inventory(p_order_id uuid, p_payment_id uuid, p_user uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  v_stock numeric;
  v_movement uuid;
  v_folio text;
  v_business uuid;
BEGIN
  SELECT folio, business_id INTO v_folio, v_business FROM orders WHERE id = p_order_id;

  FOR r IN
    WITH pending AS (
      UPDATE order_items SET inventory_deducted_at = now()
       WHERE order_id = p_order_id AND inventory_deducted_at IS NULL
      RETURNING product_id, quantity
    )
    SELECT p.inventory_item_id AS item_id, sum(x.quantity) AS qty, string_agg(DISTINCT p.name, ', ') AS product_name
      FROM pending x
      JOIN products p ON p.id = x.product_id
      JOIN inventory_items ii ON ii.id = p.inventory_item_id AND ii.track_mode = 'auto' AND ii.deleted_at IS NULL
     GROUP BY p.inventory_item_id
     ORDER BY p.inventory_item_id
  LOOP
    UPDATE inventory_items SET stock_current = stock_current - r.qty WHERE id = r.item_id RETURNING stock_current INTO v_stock;
    INSERT INTO inventory_movements (item_id, business_id, type, delta, ref_entity_id, reason, created_by)
    VALUES (r.item_id, v_business, 'auto_sale', -r.qty, p_payment_id, 'Venta orden ' || coalesce(v_folio, p_order_id::text), p_user)
    RETURNING id INTO v_movement;
    INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
    VALUES (v_business, p_user, 'auto_sale', 'inventory', r.item_id,
      jsonb_build_object('type', 'auto_sale', 'product', r.product_name, 'delta', -r.qty, 'new_stock', v_stock,
                         'movement_id', v_movement, 'payment_id', p_payment_id, 'order_id', p_order_id, 'folio', v_folio));
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_deduct_inventory(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.auto_deduct_inventory_on_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'paid' THEN PERFORM pos_deduct_inventory(NEW.order_id, NEW.id, NEW.created_by); END IF;
  RETURN NEW;
END $$;

-- El inventario regresa cuando la orden se queda sin ningún pago vigente (ahí se cancela).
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

-- ── 9. Anular y reembolsar ──────────────────────────────────────────────────
-- La orden solo se cancela si no le queda ningún otro pago vigente.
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
REVOKE EXECUTE ON FUNCTION public.pos_reverse_payment(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.void_payment(p_payment_id uuid, p_void_reason text, p_user_id uuid)
RETURNS json LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT pos_reverse_payment(p_payment_id, p_void_reason, 'void');
$$;
CREATE OR REPLACE FUNCTION public.refund_payment(p_payment_id uuid, p_refund_reason text, p_user_id uuid)
RETURNS json LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT pos_reverse_payment(p_payment_id, p_refund_reason, 'refund');
$$;

-- ── 10. Permiso de descuento configurable ───────────────────────────────────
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

-- ── 11. Venta atómica e idempotente ─────────────────────────────────────────
-- Corre con los permisos de quien llama (RLS y reglas anteriores aplican). Reenviarla devuelve el mismo folio.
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
REVOKE EXECUTE ON FUNCTION public.pos_create_order(jsonb, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_create_order(jsonb, jsonb, jsonb) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.pos_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_role(uuid) TO authenticated, service_role;

-- ── 12. Movimientos manuales de inventario: solo personal vigente ───────────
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
DROP TRIGGER IF EXISTS b_guard_movement ON inventory_movements;
CREATE TRIGGER b_guard_movement BEFORE INSERT ON inventory_movements FOR EACH ROW EXECUTE FUNCTION guard_inventory_movement();

-- ── 13. Empleados desactivados: ningún acceso ───────────────────────────────
-- 'disabled' = tiene una membresía desactivada y ninguna vigente. (Los de un negocio eliminado
-- siguen su propio camino: cuenta bloqueada.)
CREATE OR REPLACE FUNCTION public.my_access_status()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM business_memberships WHERE user_id = auth.uid() AND status = 'active' AND deleted_at IS NULL) THEN 'active'
    WHEN EXISTS (SELECT 1 FROM business_memberships WHERE user_id = auth.uid()
                   AND (status = 'disabled' OR deleted_at IS NOT NULL)
                   AND disabled_reason IS DISTINCT FROM 'business_deleted') THEN 'disabled'
    ELSE 'none'
  END;
$$;
REVOKE EXECUTE ON FUNCTION public.my_access_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_access_status() TO authenticated, service_role;

-- Tampoco puede abrirse un negocio nuevo desde la cuenta desactivada.
CREATE OR REPLACE FUNCTION public.guard_disabled_signup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.user_id = auth.uid() AND my_access_status() = 'disabled' THEN
    RAISE EXCEPTION 'Tu usuario fue desactivado: no tienes acceso.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_guard_disabled_signup ON business_memberships;
CREATE TRIGGER b_guard_disabled_signup BEFORE INSERT ON business_memberships FOR EACH ROW EXECUTE FUNCTION guard_disabled_signup();

DROP POLICY IF EXISTS active_member_only ON public.subscriptions;
CREATE POLICY active_member_only ON public.subscriptions AS RESTRICTIVE FOR SELECT TO authenticated
  USING (public.pos_role(business_id) IS NOT NULL OR public.is_admin());

-- Los desactivados no ocupan lugar en el plan.
CREATE OR REPLACE FUNCTION public.enforce_user_limit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  current_count int;
  max_limit int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.business_id::text || '_users'));
  SELECT count(*) INTO current_count FROM business_memberships
   WHERE business_id = NEW.business_id AND deleted_at IS NULL AND status <> 'disabled';
  SELECT coalesce(limits_users, 3) INTO max_limit FROM businesses WHERE id = NEW.business_id;
  IF current_count >= max_limit THEN
    RAISE EXCEPTION 'Límite de usuarios alcanzado (% de %)', current_count, max_limit;
  END IF;
  RETURN NEW;
END $$;

-- ── 14. Planes: solo la plataforma los cambia ───────────────────────────────
-- Antes el dueño podía activarse cualquier plan sin pagar.
CREATE OR REPLACE FUNCTION public.change_business_plan(p_business_id uuid, p_plan_slug text, p_notes text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_plan record;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_ERROR', 'message', 'No autenticado');
  END IF;
  IF NOT is_admin() THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'El plan lo cambia el equipo de GastroOS. Contáctanos para cambiarlo.');
  END IF;
  SELECT id, slug, price, billing_interval INTO v_plan FROM plans WHERE slug = p_plan_slug AND active = true;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'code', 'VALIDATION_ERROR', 'message', 'Plan no encontrado: ' || coalesce(p_plan_slug, 'null'));
  END IF;
  UPDATE subscriptions SET
    plan_id = v_plan.id, status = 'active', plan_code_snapshot = v_plan.slug, price_snapshot = v_plan.price,
    billing_interval = v_plan.billing_interval, current_period_start = now(),
    current_period_end = now() + CASE WHEN v_plan.billing_interval = 'annual' THEN interval '1 year' ELSE interval '1 month' END,
    trial_end = NULL, assigned_by = auth.uid(), notes = p_notes, updated_at = now()
  WHERE business_id = p_business_id;
  PERFORM apply_plan_limits_to_business(p_business_id, v_plan.id);
  RETURN jsonb_build_object('success', true, 'code', 'PLAN_CHANGED', 'message', 'Plan actualizado a ' || v_plan.slug, 'plan_code', v_plan.slug);
END $$;
REVOKE EXECUTE ON FUNCTION public.change_business_plan(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_business_plan(uuid, text, text) TO authenticated, service_role;

-- ── 15. Límite de intentos que sobrevive reinicios e instancias ─────────────
-- Las claves llegan ya resumidas (hash) desde el servidor: no se guardan teléfonos ni IP.
CREATE TABLE IF NOT EXISTS public.rate_limit_hits (key text NOT NULL, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS idx_rate_limit_hits ON public.rate_limit_hits (key, at);
ALTER TABLE public.rate_limit_hits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_hits FROM PUBLIC, anon, authenticated;

-- Cuenta los intentos vigentes de cada clave; con p_add registra uno más. Devuelve el mayor conteo previo.
CREATE OR REPLACE FUNCTION public.rate_limit(p_keys text[], p_window_seconds integer, p_add boolean)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer;
BEGIN
  SELECT coalesce(max(n), 0) INTO v_count FROM (
    SELECT count(*)::integer AS n FROM rate_limit_hits
     WHERE key = ANY (p_keys) AND at > now() - make_interval(secs => p_window_seconds) GROUP BY key) c;
  IF p_add THEN
    INSERT INTO rate_limit_hits (key) SELECT unnest(p_keys);
    DELETE FROM rate_limit_hits WHERE at < now() - interval '1 day';
  END IF;
  RETURN v_count;
END $$;
REVOKE EXECUTE ON FUNCTION public.rate_limit(text[], integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit(text[], integer, boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
