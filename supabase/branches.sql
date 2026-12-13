-- =============================================================================
-- SUCURSALES dentro de un mismo negocio
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy:
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 --single-transaction < supabase/branches.sql
--
-- Modelo:
--   · Un negocio tiene N sucursales (`branches`). La carta (categorías, productos, extras, recetas),
--     los clientes, la suscripción, el inventario y el bot de WhatsApp son del NEGOCIO.
--   · Las ventas son de la SUCURSAL: órdenes, renglones, cobros, turnos de caja, movimientos de
--     caja, gastos y comidas del personal llevan `branch_id`. Cada sucursal tiene su propia caja.
--   · Un usuario trabaja en TODAS las sucursales (`business_memberships.branch_id` NULL: dueño o
--     administrador general) o en UNA (cajero/administrador de esa sucursal).
--   · Los folios siguen siendo uno por negocio (únicos entre sucursales).
--   · RLS y las funciones sensibles (cancelar, anular, devolver, cortar caja, reportes) validan la sucursal.
--   · Un trigger rellena `branch_id` si un cliente viejo (iPad con la versión anterior) no lo manda.
-- =============================================================================

-- ── 0. Se quita "clientes compartidos entre negocios" (reemplazado por sucursales) ─────────────
DROP POLICY IF EXISTS "customers_select" ON customers;
CREATE POLICY "customers_select" ON customers
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));
DROP POLICY IF EXISTS "customer_addresses_select" ON customer_addresses;
CREATE POLICY "customer_addresses_select" ON customer_addresses
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));
DROP FUNCTION IF EXISTS customer_business_ids_for_user();
ALTER TABLE businesses DROP CONSTRAINT IF EXISTS businesses_customers_source_not_self;
ALTER TABLE businesses DROP COLUMN IF EXISTS customers_source_id;

CREATE OR REPLACE FUNCTION upsert_customer_from_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := nullif(btrim(NEW.customer_name), '');
  v_phone text := NEW.customer_phone;
  v_id uuid;
  v_is_new_order boolean := (TG_OP = 'INSERT');
BEGIN
  IF NEW.deleted_at IS NOT NULL OR (v_name IS NULL AND v_phone IS NULL) THEN
    RETURN NEW;
  END IF;

  IF v_phone IS NOT NULL THEN
    INSERT INTO customers (business_id, name, phone, orders_count, last_order_at)
    VALUES (NEW.business_id, v_name, v_phone, 1, now())
    ON CONFLICT (business_id, phone) WHERE phone IS NOT NULL DO UPDATE
      SET name = coalesce(EXCLUDED.name, customers.name),
          orders_count = customers.orders_count + CASE WHEN v_is_new_order THEN 1 ELSE 0 END,
          last_order_at = now(),
          updated_at = now()
    RETURNING id INTO v_id;
    -- Si ese nombre existía como cliente SIN teléfono, se fusiona aquí: sus pedidos, su conteo y
    -- sus direcciones pasan al cliente con teléfono. (El UPDATE de orders solo toca customer_id,
    -- que no está en la lista del trigger: no se vuelve a disparar.)
    IF v_name IS NOT NULL THEN
      DECLARE
        v_old uuid;
        v_old_count integer;
      BEGIN
        SELECT id, orders_count INTO v_old, v_old_count FROM customers
        WHERE business_id = NEW.business_id AND phone IS NULL AND lower(btrim(name)) = lower(v_name);
        IF v_old IS NOT NULL AND v_old <> v_id THEN
          UPDATE orders SET customer_id = v_id WHERE customer_id = v_old;
          UPDATE customers SET orders_count = orders_count + coalesce(v_old_count, 0) WHERE id = v_id;
          UPDATE customer_addresses ca SET customer_id = v_id
          WHERE ca.customer_id = v_old
            AND NOT EXISTS (SELECT 1 FROM customer_addresses x WHERE x.customer_id = v_id AND lower(btrim(x.address)) = lower(btrim(ca.address)));
          DELETE FROM customers WHERE id = v_old;
        END IF;
      END;
    END IF;
  ELSE
    INSERT INTO customers (business_id, name, phone, orders_count, last_order_at)
    VALUES (NEW.business_id, v_name, NULL, 1, now())
    ON CONFLICT (business_id, lower(btrim(name))) WHERE phone IS NULL DO UPDATE
      SET orders_count = customers.orders_count + CASE WHEN v_is_new_order THEN 1 ELSE 0 END,
          last_order_at = now(),
          updated_at = now()
    RETURNING id INTO v_id;
  END IF;

  NEW.customer_id := v_id;

  IF nullif(btrim(NEW.delivery_address), '') IS NOT NULL THEN
    INSERT INTO customer_addresses (customer_id, business_id, address, reference)
    VALUES (v_id, NEW.business_id, btrim(NEW.delivery_address), nullif(btrim(NEW.delivery_reference), ''))
    ON CONFLICT (customer_id, lower(btrim(address))) DO UPDATE
      SET reference = coalesce(EXCLUDED.reference, customer_addresses.reference),
          uses = customer_addresses.uses + 1,
          last_used_at = now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION upsert_customer_from_order() FROM PUBLIC, anon;

-- ── 1. Sucursales ──────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS branches (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  position integer NOT NULL DEFAULT 0,
  is_default boolean NOT NULL DEFAULT false,          -- la sucursal principal (la que usan los clientes viejos)
  active boolean NOT NULL DEFAULT true,                -- archivada = no se elige para vender, su historial se conserva
  print_enabled boolean NOT NULL DEFAULT true,         -- ¿esta sucursal imprime tickets?
  whatsapp_orders boolean NOT NULL DEFAULT true,       -- ¿aquí llegan los pedidos del bot de WhatsApp?
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_name ON branches(business_id, lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_default ON branches(business_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS idx_branches_business ON branches(business_id);

-- Toda sucursal existente de negocio sin sucursales: una "Principal".
INSERT INTO branches (business_id, name, is_default)
SELECT b.id, 'Principal', true FROM businesses b
WHERE NOT EXISTS (SELECT 1 FROM branches x WHERE x.business_id = b.id);

-- ── 2. Columnas branch_id ──────────────────────────────────────────────────────────────────────
ALTER TABLE business_memberships ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id) ON DELETE RESTRICT;
DO $$ BEGIN
  ALTER TABLE business_memberships ADD CONSTRAINT memberships_owner_all_branches CHECK (role <> 'OWNER' OR branch_id IS NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE orders          ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE order_items     ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE payments        ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE cash_registers  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE cash_movements  ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE expenses        ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);
ALTER TABLE staff_meals     ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES branches(id);

-- Lo que ya existe pasa a la sucursal principal de su negocio (sin disparar triggers: no cambia
-- updated_at, no genera avisos de WhatsApp ni toca clientes).
SET LOCAL session_replication_role = replica;
UPDATE orders t         SET branch_id = d.id FROM branches d WHERE t.branch_id IS NULL AND d.business_id = t.business_id AND d.is_default;
UPDATE order_items t    SET branch_id = d.id FROM branches d WHERE t.branch_id IS NULL AND d.business_id = t.business_id AND d.is_default;
UPDATE payments t       SET branch_id = d.id FROM branches d WHERE t.branch_id IS NULL AND d.business_id = t.business_id AND d.is_default;
UPDATE cash_registers t SET branch_id = d.id FROM branches d WHERE t.branch_id IS NULL AND d.business_id = t.business_id AND d.is_default;
UPDATE cash_movements t SET branch_id = d.id FROM branches d WHERE t.branch_id IS NULL AND d.business_id = t.business_id AND d.is_default;
UPDATE expenses t       SET branch_id = d.id FROM branches d WHERE t.branch_id IS NULL AND d.business_id = t.business_id AND d.is_default;
UPDATE staff_meals t    SET branch_id = d.id FROM branches d WHERE t.branch_id IS NULL AND d.business_id = t.business_id AND d.is_default;
SET LOCAL session_replication_role = origin;

ALTER TABLE orders          ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE order_items     ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE payments        ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE cash_registers  ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE cash_movements  ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE expenses        ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE staff_meals     ALTER COLUMN branch_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_branch_status ON orders(branch_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_orders_branch_created ON orders(branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_branch_paid ON payments(branch_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_cash_registers_branch ON cash_registers(branch_id, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_memberships_branch ON business_memberships(branch_id) WHERE branch_id IS NOT NULL;

-- Un turno de caja abierto por usuario Y SUCURSAL (antes: por negocio). El dueño puede tener caja en dos sucursales.
DROP INDEX IF EXISTS idx_one_open_register_per_user;
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_open_register_per_user_branch
  ON cash_registers(branch_id, opened_by) WHERE status = 'open' AND deleted_at IS NULL;

-- Todo negocio nuevo (onboarding, panel de administración…) nace con su sucursal principal.
CREATE OR REPLACE FUNCTION create_default_branch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO branches (business_id, name, is_default) VALUES (NEW.id, 'Principal', true)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION create_default_branch() FROM PUBLIC, anon;
DROP TRIGGER IF EXISTS trg_businesses_default_branch ON businesses;
CREATE TRIGGER trg_businesses_default_branch AFTER INSERT ON businesses FOR EACH ROW EXECUTE FUNCTION create_default_branch();

-- La bitácora del negocio la ven el dueño y los administradores GENERALES (no los de una sola sucursal).
DROP POLICY IF EXISTS "audit_logs_read_owner_admin" ON audit_logs;
CREATE POLICY "audit_logs_read_owner_admin" ON audit_logs FOR SELECT
  USING (business_id IN (SELECT business_id FROM business_memberships
                          WHERE user_id = auth.uid() AND status = 'active' AND branch_id IS NULL
                            AND role = ANY (ARRAY['OWNER', 'ADMIN'])));

-- ── 3. Quién puede ver qué sucursal ────────────────────────────────────────────────────────────
-- Sucursales del usuario: todas las de su negocio (membresía sin sucursal) o solo la suya.
CREATE OR REPLACE FUNCTION accessible_branch_ids_for_user()
RETURNS SETOF uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT br.id
  FROM business_memberships bm
  JOIN businesses b ON b.id = bm.business_id AND b.deleted_at IS NULL
  JOIN branches br ON br.business_id = bm.business_id
  WHERE bm.user_id = auth.uid()
    AND bm.status = 'active'
    AND (bm.branch_id IS NULL OR bm.branch_id = br.id);
$$;
REVOKE ALL ON FUNCTION accessible_branch_ids_for_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION accessible_branch_ids_for_user() TO authenticated;

CREATE OR REPLACE FUNCTION default_branch_id(p_business_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM branches WHERE business_id = p_business_id
  ORDER BY is_default DESC, active DESC, position, created_at LIMIT 1;
$$;
REVOKE ALL ON FUNCTION default_branch_id(uuid) FROM PUBLIC, anon;

-- ── 4. branch_id automático (clientes viejos y filas derivadas) ────────────────────────────────
-- Renglones y cobros heredan la sucursal de su orden / caja; lo demás, la del usuario (o la principal).
CREATE OR REPLACE FUNCTION set_row_branch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.branch_id IS NULL THEN
    IF TG_TABLE_NAME = 'order_items' THEN
      SELECT branch_id INTO NEW.branch_id FROM orders WHERE id = NEW.order_id;
    ELSIF TG_TABLE_NAME = 'payments' THEN
      SELECT branch_id INTO NEW.branch_id FROM cash_registers WHERE id = NEW.cash_register_id;
      IF NEW.branch_id IS NULL THEN SELECT branch_id INTO NEW.branch_id FROM orders WHERE id = NEW.order_id; END IF;
    ELSIF TG_TABLE_NAME IN ('cash_movements', 'staff_meals') THEN
      SELECT branch_id INTO NEW.branch_id FROM cash_registers WHERE id = NEW.cash_register_id;
    END IF;
  END IF;
  IF NEW.branch_id IS NULL THEN
    SELECT branch_id INTO NEW.branch_id FROM business_memberships
     WHERE user_id = auth.uid() AND business_id = NEW.business_id AND status = 'active' LIMIT 1;
    IF NEW.branch_id IS NULL THEN NEW.branch_id := default_branch_id(NEW.business_id); END IF;
  END IF;
  -- La sucursal tiene que ser del mismo negocio.
  IF NOT EXISTS (SELECT 1 FROM branches WHERE id = NEW.branch_id AND business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'La sucursal no pertenece a este negocio';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION set_row_branch() FROM PUBLIC, anon;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['orders','order_items','payments','cash_registers','cash_movements','expenses','staff_meals'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS a_set_branch ON %I', t);
    EXECUTE format('CREATE TRIGGER a_set_branch BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION set_row_branch()', t);
  END LOOP;
END $$;

-- ── 5. RLS por sucursal ────────────────────────────────────────────────────────────────────────
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "branches_select" ON branches;
CREATE POLICY "branches_select" ON branches FOR SELECT
  USING (business_id IN (SELECT active_business_ids_for_user()) AND id IN (SELECT accessible_branch_ids_for_user()));
-- Sin políticas de escritura: se administran con create_branch / update_branch.

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['orders','order_items','payments','cash_registers','cash_movements','expenses'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "tenant_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "tenant_isolation" ON %I FOR ALL
      USING (business_id IN (SELECT active_business_ids_for_user()) AND branch_id IN (SELECT accessible_branch_ids_for_user()))
      WITH CHECK (business_id IN (SELECT active_business_ids_for_user()) AND branch_id IN (SELECT accessible_branch_ids_for_user()))$p$, t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "staff_meals_select" ON staff_meals;
CREATE POLICY "staff_meals_select" ON staff_meals FOR SELECT
  USING (business_id IN (SELECT active_business_ids_for_user()) AND branch_id IN (SELECT accessible_branch_ids_for_user()));

DROP POLICY IF EXISTS "staff_meals_insert" ON staff_meals;
CREATE POLICY "staff_meals_insert" ON staff_meals FOR INSERT
  WITH CHECK (
    created_by = auth.uid()
    AND branch_id IN (SELECT accessible_branch_ids_for_user())
    AND business_id IN (SELECT business_id FROM business_memberships
                         WHERE user_id = auth.uid() AND status = 'active' AND role = ANY (ARRAY['OWNER','ADMIN','CASHIER']))
    AND EXISTS (SELECT 1 FROM cash_registers r
                 WHERE r.id = staff_meals.cash_register_id AND r.business_id = staff_meals.business_id
                   AND r.status = 'open' AND r.deleted_at IS NULL)
  );

DROP POLICY IF EXISTS "staff_meals_update" ON staff_meals;
CREATE POLICY "staff_meals_update" ON staff_meals FOR UPDATE
  USING (
    branch_id IN (SELECT accessible_branch_ids_for_user())
    AND business_id IN (SELECT business_id FROM business_memberships
                         WHERE user_id = auth.uid() AND status = 'active' AND role = ANY (ARRAY['OWNER','ADMIN','CASHIER']))
    AND EXISTS (SELECT 1 FROM cash_registers r WHERE r.id = staff_meals.cash_register_id AND r.status = 'open')
  )
  WITH CHECK (business_id IN (SELECT active_business_ids_for_user()) AND branch_id IN (SELECT accessible_branch_ids_for_user()));

-- La bitácora acepta la entidad "branch".
ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_entity_check;
ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_entity_check
  CHECK (entity = ANY (ARRAY['order','payment','cash_register','cash_movement','inventory','product','subscription','business','branch']));

-- ── 6. Administrar sucursales (solo el dueño) ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION create_branch(p_business_id uuid, p_name text, p_print_enabled boolean DEFAULT false, p_whatsapp_orders boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_id uuid; v_pos integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM business_memberships WHERE user_id = auth.uid() AND business_id = p_business_id
                  AND role = 'OWNER' AND status = 'active') THEN
    RAISE EXCEPTION 'Solo el dueño puede crear sucursales' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN RAISE EXCEPTION 'El nombre de la sucursal es obligatorio'; END IF;
  SELECT COALESCE(MAX(position), -1) + 1 INTO v_pos FROM branches WHERE business_id = p_business_id;
  INSERT INTO branches (business_id, name, position, print_enabled, whatsapp_orders)
  VALUES (p_business_id, btrim(p_name), v_pos, COALESCE(p_print_enabled, false), COALESCE(p_whatsapp_orders, false))
  RETURNING id INTO v_id;
  INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
  VALUES (p_business_id, auth.uid(), 'create', 'branch', v_id, jsonb_build_object('name', btrim(p_name)));
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Ya existe una sucursal con ese nombre';
END;
$$;
REVOKE ALL ON FUNCTION create_branch(uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION create_branch(uuid, text, boolean, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION update_branch(p_branch_id uuid, p_name text, p_active boolean, p_print_enabled boolean, p_whatsapp_orders boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_b branches%ROWTYPE;
BEGIN
  SELECT * INTO v_b FROM branches WHERE id = p_branch_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sucursal no encontrada'; END IF;
  IF NOT EXISTS (SELECT 1 FROM business_memberships WHERE user_id = auth.uid() AND business_id = v_b.business_id
                  AND role = 'OWNER' AND status = 'active') THEN
    RAISE EXCEPTION 'Solo el dueño puede editar sucursales' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) = 0 THEN RAISE EXCEPTION 'El nombre de la sucursal es obligatorio'; END IF;
  IF v_b.is_default AND NOT COALESCE(p_active, true) THEN
    RAISE EXCEPTION 'La sucursal principal no se puede archivar';
  END IF;
  IF NOT COALESCE(p_active, true) AND EXISTS (SELECT 1 FROM cash_registers WHERE branch_id = p_branch_id AND status = 'open' AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Esa sucursal tiene un turno de caja abierto. Ciérralo antes de archivarla';
  END IF;
  UPDATE branches SET name = btrim(p_name), active = COALESCE(p_active, active),
         print_enabled = COALESCE(p_print_enabled, print_enabled),
         whatsapp_orders = COALESCE(p_whatsapp_orders, whatsapp_orders)
   WHERE id = p_branch_id;
  INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
  VALUES (v_b.business_id, auth.uid(), 'update', 'branch', p_branch_id,
          jsonb_build_object('name', btrim(p_name), 'active', p_active, 'print_enabled', p_print_enabled, 'whatsapp_orders', p_whatsapp_orders));
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Ya existe una sucursal con ese nombre';
END;
$$;
REVOKE ALL ON FUNCTION update_branch(uuid, text, boolean, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION update_branch(uuid, text, boolean, boolean, boolean) TO authenticated;

-- ── 7. Funciones existentes, ahora con sucursal ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.cancel_order(p_order_id uuid, p_cancel_reason text, p_user_id uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_order record;
  v_payment record;
  v_actor_user_id uuid;
  v_role text;
BEGIN
  -- p_user_id se ignora para fines de autorización/auditoría: nunca se
  -- confía en lo que manda el cliente. El actor real sale de la sesión.
  v_actor_user_id := auth.uid();
  IF v_actor_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  SELECT role INTO v_role
  FROM business_memberships
  WHERE business_id = v_order.business_id AND user_id = v_actor_user_id AND status = 'active';

  IF v_role IS NULL OR NOT business_role_can(v_order.business_id, v_role, 'order:cancel') THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  -- Un administrador de una sucursal solo opera en la suya.
  IF v_order.branch_id NOT IN (SELECT accessible_branch_ids_for_user()) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;

  IF v_order.status NOT IN ('OPEN', 'IN_PREP') THEN
    RAISE EXCEPTION 'Order cannot be cancelled in status: %', v_order.status;
  END IF;

  SELECT * INTO v_payment
  FROM payments
  WHERE order_id = p_order_id
    AND status = 'paid'
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'Cannot cancel paid order. Use refund/void instead.';
  END IF;

  UPDATE orders
  SET
    status = 'CANCELLED',
    cancel_reason = p_cancel_reason,
    cancelled_at = NOW(),
    updated_at = NOW()
  WHERE id = p_order_id;

  INSERT INTO audit_logs (
    business_id, actor_user_id, action, entity, entity_id, metadata
  ) VALUES (
    v_order.business_id,
    v_actor_user_id,
    'cancel',
    'order',
    p_order_id,
    jsonb_build_object(
      'reason', p_cancel_reason,
      'folio', v_order.folio,
      'previous_status', v_order.status
    )
  );

  RETURN json_build_object('success', true, 'folio', v_order.folio);
END;
$function$;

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
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.close_cash_register(p_cash_register_id uuid, p_counted_cash numeric, p_keep_float_amount numeric, p_closing_notes text DEFAULT NULL::text, p_count_breakdown jsonb DEFAULT NULL::jsonb, p_payroll_amount numeric DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_register record;
  v_business record;
  v_summary jsonb;
  v_expected_cash numeric;
  v_difference numeric;
  v_threshold numeric;
  v_withdrawn_cash numeric;
  v_requires_review boolean := false;
  v_user_id uuid;
  v_role text;
  v_breakdown_total numeric := 0;
BEGIN
  v_user_id := auth.uid();

  SELECT * INTO v_register
  FROM cash_registers
  WHERE id = p_cash_register_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Cash register not found'; END IF;
  IF v_register.status != 'open' THEN RAISE EXCEPTION 'Cash register is already closed'; END IF;

  -- Cierra el turno quien lo abrió, o un administrador/dueño del negocio.
  IF coalesce(auth.role(), '') <> 'service_role' AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    SELECT role INTO v_role FROM business_memberships
    WHERE user_id = v_user_id AND business_id = v_register.business_id AND status = 'active';
    IF v_role IS NULL OR v_register.branch_id NOT IN (SELECT accessible_branch_ids_for_user()) OR (v_register.opened_by <> v_user_id AND v_role NOT IN ('OWNER', 'ADMIN')) THEN
      RAISE EXCEPTION 'Solo quien abrió el turno (o un administrador) puede cerrarlo';
    END IF;
  END IF;

  IF COALESCE(p_payroll_amount, 0) < 0 THEN RAISE EXCEPTION 'El sueldo no puede ser negativo'; END IF;

  IF p_count_breakdown IS NOT NULL THEN
     v_breakdown_total := v_breakdown_total + COALESCE((
        SELECT SUM(key::numeric * value::numeric)
        FROM jsonb_each_text(p_count_breakdown->'cash')
     ), 0);

     v_breakdown_total := v_breakdown_total + COALESCE((
        SELECT SUM(key::numeric * value::numeric)
        FROM jsonb_each_text(p_count_breakdown->'coins')
     ), 0);

     IF p_count_breakdown ? 'total' AND (p_count_breakdown->>'total')::numeric != p_counted_cash THEN
        RAISE EXCEPTION 'Breakdown total property (%) does not match counted cash input (%)',
            (p_count_breakdown->>'total'), p_counted_cash;
     END IF;

     IF v_breakdown_total != p_counted_cash THEN
          RAISE EXCEPTION 'Calculated breakdown total (%) does not match counted cash (%)', v_breakdown_total, p_counted_cash;
     END IF;
  END IF;

  -- El sueldo sale de la caja ANTES de calcular lo esperado: así el cuadre ya lo descuenta.
  IF COALESCE(p_payroll_amount, 0) > 0 THEN
    INSERT INTO cash_movements (business_id, cash_register_id, type, amount, reason, created_by, kind)
    VALUES (v_register.business_id, p_cash_register_id, 'out', p_payroll_amount, 'Sueldo del turno',
            COALESCE(v_user_id, v_register.opened_by), 'payroll');
  END IF;

  SELECT * INTO v_business FROM businesses WHERE id = v_register.business_id;
  v_threshold := COALESCE(v_business.cash_difference_threshold, 20.00);

  v_summary := get_cash_register_summary(p_cash_register_id);
  v_expected_cash := (v_summary->>'expected_cash')::numeric;
  v_difference := p_counted_cash - v_expected_cash;

  v_requires_review := (ABS(v_difference) > v_threshold);

  IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_summary->'warnings') w
      WHERE w->>'severity' = 'critical'
  ) THEN
      v_requires_review := true;
  END IF;

  IF v_requires_review AND (p_closing_notes IS NULL OR length(trim(p_closing_notes)) = 0) THEN
       RAISE EXCEPTION 'Closing notes are mandatory when review is required (Difference > % or Critical Warnings)', v_threshold;
  END IF;

  v_withdrawn_cash := GREATEST(0, p_counted_cash - p_keep_float_amount);

  v_summary := v_summary || jsonb_build_object(
      'counted_cash', p_counted_cash,
      'difference', v_difference,
      'keep_float_amount', p_keep_float_amount,
      'withdrawn_cash', v_withdrawn_cash,
      'closing_notes', p_closing_notes
  );

  UPDATE cash_registers
  SET
    status = 'closed',
    closed_at = NOW(),
    closed_by = COALESCE(v_user_id, v_register.opened_by),
    counted_cash = p_counted_cash,
    expected_cash_snapshot = v_expected_cash,
    keep_float_amount = p_keep_float_amount,
    withdrawn_cash = v_withdrawn_cash,
    closing_notes = p_closing_notes,
    requires_review = v_requires_review,
    count_breakdown = p_count_breakdown,
    summary_snapshot = v_summary,
    updated_at = NOW()
  WHERE id = p_cash_register_id;

  IF v_withdrawn_cash > 0 THEN
    INSERT INTO cash_movements (
      business_id, cash_register_id, type, amount, reason, created_by, kind
    ) VALUES (
      v_register.business_id, p_cash_register_id, 'out', v_withdrawn_cash, 'Retiro de Cierre',
      COALESCE(v_user_id, v_register.opened_by), 'close'
    );
  END IF;

  INSERT INTO audit_logs (
    business_id, actor_user_id, action, entity, entity_id, metadata
  ) VALUES (
    v_register.business_id,
    v_user_id,
    'close_register',
    'cash_register',
    p_cash_register_id,
    jsonb_build_object(
        'summary_snapshot', v_summary,
        'actor', v_user_id,
        'requires_review', v_requires_review
    )
  );

  RETURN v_summary;
END;
$function$;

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

-- get_sales_report cambia de firma (nuevo parámetro opcional p_branch_id): se reemplaza la anterior.
DROP FUNCTION IF EXISTS public.get_sales_report(uuid, date, date);
CREATE OR REPLACE FUNCTION public.get_sales_report(p_business_id uuid, p_from date, p_to date, p_branch_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_role text;
  v_tz constant text := 'America/Mexico_City';
  v_days int;
  v_prev_from date;
  v_prev_to date;
  v_revenue numeric;
  v_orders int;
  v_units int;
  v_by_method jsonb;
  v_by_day jsonb;
  v_by_branch jsonb;
  v_products jsonb;
  v_prev_revenue numeric;
  v_prev_orders int;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '28000';
  END IF;

  SELECT m.role INTO v_role FROM business_memberships m
   WHERE m.business_id = p_business_id AND m.user_id = v_uid AND m.status = 'active';
  IF v_role IS NULL OR NOT business_role_can(p_business_id, v_role, 'report:sales') THEN
    RAISE EXCEPTION 'Sin permiso para ver reportes' USING ERRCODE = '42501';
  END IF;

  IF p_branch_id IS NOT NULL AND (
       NOT EXISTS (SELECT 1 FROM branches WHERE id = p_branch_id AND business_id = p_business_id)
       OR p_branch_id NOT IN (SELECT accessible_branch_ids_for_user())
     ) THEN
    RAISE EXCEPTION 'Sin permiso para ver esa sucursal' USING ERRCODE = '42501';
  END IF;

  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 731 THEN
    RAISE EXCEPTION 'Rango de fechas inválido' USING ERRCODE = '22023';
  END IF;

  v_days := (p_to - p_from) + 1;
  v_prev_to := p_from - 1;
  v_prev_from := p_from - v_days;

  DROP TABLE IF EXISTS _rp;
  DROP TABLE IF EXISTS _ro;

  -- Pagos cobrados del periodo (y del periodo anterior de la misma duración)
  CREATE TEMP TABLE _rp ON COMMIT DROP AS
    SELECT p.order_id, p.amount, p.method, p.branch_id, (p.paid_at AT TIME ZONE v_tz)::date AS d
      FROM payments p
     WHERE p.business_id = p_business_id AND p.status = 'paid' AND p.deleted_at IS NULL AND p.paid_at IS NOT NULL
       AND p.branch_id IN (SELECT accessible_branch_ids_for_user()) AND (p_branch_id IS NULL OR p.branch_id = p_branch_id)
       AND (p.paid_at AT TIME ZONE v_tz)::date BETWEEN v_prev_from AND p_to;

  SELECT COALESCE(SUM(amount), 0) INTO v_revenue FROM _rp WHERE d BETWEEN p_from AND p_to;
  SELECT COALESCE(SUM(amount), 0) INTO v_prev_revenue FROM _rp WHERE d BETWEEN v_prev_from AND v_prev_to;

  -- Cada orden en el día de su primer cobro
  CREATE TEMP TABLE _ro ON COMMIT DROP AS
    SELECT order_id, MIN(d) AS d, (array_agg(branch_id))[1] AS branch_id FROM _rp GROUP BY order_id;

  SELECT COUNT(*) INTO v_orders FROM _ro WHERE d BETWEEN p_from AND p_to;
  SELECT COUNT(*) INTO v_prev_orders FROM _ro WHERE d BETWEEN v_prev_from AND v_prev_to;

  SELECT COALESCE(jsonb_object_agg(method, total), '{}'::jsonb) INTO v_by_method
    FROM (SELECT method, ROUND(SUM(amount), 2) AS total FROM _rp WHERE d BETWEEN p_from AND p_to GROUP BY method) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('date', g.d, 'total', COALESCE(t.total, 0), 'orders', COALESCE(o.n, 0)) ORDER BY g.d), '[]'::jsonb)
    INTO v_by_day
    FROM generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') AS gs(day)
    CROSS JOIN LATERAL (SELECT gs.day::date AS d) g
    LEFT JOIN (SELECT d, ROUND(SUM(amount), 2) AS total FROM _rp WHERE d BETWEEN p_from AND p_to GROUP BY d) t ON t.d = g.d
    LEFT JOIN (SELECT d, COUNT(*) AS n FROM _ro WHERE d BETWEEN p_from AND p_to GROUP BY d) o ON o.d = g.d;

  -- Por sucursal (para comparar sucursales en el reporte global)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'branch_id', b.id, 'name', b.name,
           'revenue', COALESCE(r.rev, 0), 'orders', COALESCE(o.n, 0), 'units', COALESCE(u.q, 0)
         ) ORDER BY b.position, b.name), '[]'::jsonb)
    INTO v_by_branch
    FROM branches b
    LEFT JOIN (SELECT branch_id, ROUND(SUM(amount), 2) AS rev FROM _rp WHERE d BETWEEN p_from AND p_to GROUP BY branch_id) r ON r.branch_id = b.id
    LEFT JOIN (SELECT branch_id, COUNT(*) AS n FROM _ro WHERE d BETWEEN p_from AND p_to GROUP BY branch_id) o ON o.branch_id = b.id
    LEFT JOIN (SELECT ro.branch_id, SUM(oi.quantity)::int AS q FROM order_items oi
                 JOIN _ro ro ON ro.order_id = oi.order_id AND ro.d BETWEEN p_from AND p_to GROUP BY ro.branch_id) u ON u.branch_id = b.id
   WHERE b.business_id = p_business_id AND b.id IN (SELECT accessible_branch_ids_for_user())
     AND (p_branch_id IS NULL OR b.id = p_branch_id);

  -- Productos vendidos (por renglón de orden) + menú activo con 0
  WITH sold AS (
    SELECT oi.product_id, oi.name_snapshot AS name, SUM(oi.quantity)::int AS qty, SUM(oi.quantity * oi.price_snapshot) AS amount
      FROM order_items oi
      JOIN _ro r ON r.order_id = oi.order_id AND r.d BETWEEN p_from AND p_to
     GROUP BY oi.product_id, oi.name_snapshot
  ), merged AS (
    SELECT s.product_id, s.name, s.qty, s.amount FROM sold s
    UNION ALL
    SELECT pr.id, pr.name, 0, 0
      FROM products pr
     WHERE pr.business_id = p_business_id AND pr.deleted_at IS NULL AND COALESCE(pr.active, true)
       AND NOT EXISTS (SELECT 1 FROM sold s WHERE s.product_id = pr.id)
  ), rows AS (
    SELECT COALESCE(c.name, 'Sin categoría') AS category, COALESCE(c.position, 9999) AS cat_pos,
           m.name, m.qty, ROUND(m.amount, 2) AS amount
      FROM merged m
      LEFT JOIN products pr ON pr.id = m.product_id
      LEFT JOIN categories c ON c.id = pr.category_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('category', category, 'cat_pos', cat_pos, 'name', name, 'qty', qty, 'amount', amount)
                            ORDER BY cat_pos, category, qty DESC, name), '[]'::jsonb),
         COALESCE(SUM(qty), 0)::int
    INTO v_products, v_units
    FROM rows;

  RETURN jsonb_build_object(
    'from', p_from, 'to', p_to,
    'revenue', v_revenue,
    'orders', v_orders,
    'units', v_units,
    'by_method', v_by_method,
    'by_day', v_by_day,
    'by_branch', v_by_branch,
    'products', v_products,
    'previous', jsonb_build_object('from', v_prev_from, 'to', v_prev_to, 'revenue', v_prev_revenue, 'orders', v_prev_orders)
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.get_sales_report(uuid, date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_report(uuid, date, date, uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

SELECT 'sucursales' AS que, count(*) FROM branches
UNION ALL SELECT 'órdenes sin sucursal', count(*) FROM orders WHERE branch_id IS NULL
UNION ALL SELECT 'cobros sin sucursal', count(*) FROM payments WHERE branch_id IS NULL;
