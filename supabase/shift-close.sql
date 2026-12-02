-- =============================================================================
-- Corte de caja práctico: sueldo del turno, consumo del personal, reporte por WhatsApp
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/shift-close.sql
-- (Hacer un pg_dump antes. Aplicar ANTES de subir el código a main: el autodeploy lo usa.)
--
-- Qué agrega:
--   1. cash_movements.kind        → distingue sueldo ('payroll') y retiro de cierre ('close') de los
--                                   movimientos manuales. El sueldo SÍ resta del efectivo esperado.
--   2. staff_meals                → consumo del personal (una hamburguesa para el empleado). NO es venta,
--                                   NO es gasto de caja, pero SÍ descuenta inventario y sale en el reporte.
--   3. get_cash_register_summary  → ahora también devuelve ventas por categoría/producto, consumo del
--                                   personal y sueldo. Solo lo puede leer un miembro del negocio.
--   4. close_cash_register        → recibe el sueldo retirado (se registra en la misma transacción).
--   5. wa_settings.report_phones  → números que reciben el reporte de cierre por WhatsApp.
--   6. cash_registers.report_*    → constancia del reporte enviado.
-- =============================================================================

BEGIN;

-- ── 1. Tipo de movimiento de caja ───────────────────────────────────────────
ALTER TABLE cash_movements ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'manual';
ALTER TABLE cash_movements DROP CONSTRAINT IF EXISTS cash_movements_kind_check;
ALTER TABLE cash_movements ADD CONSTRAINT cash_movements_kind_check CHECK (kind IN ('manual', 'payroll', 'close'));
COMMENT ON COLUMN cash_movements.kind IS 'manual = entrada/salida registrada a mano; payroll = sueldo retirado de la caja; close = retiro automático al cerrar el turno.';

UPDATE cash_movements SET kind = 'close' WHERE kind = 'manual' AND type = 'out' AND reason = 'Retiro de Cierre';

-- ── 2. Consumo del personal ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS staff_meals (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  cash_register_id uuid NOT NULL REFERENCES cash_registers(id) ON DELETE CASCADE,
  product_id uuid REFERENCES products(id) ON DELETE SET NULL,
  name_snapshot text NOT NULL,
  price_snapshot numeric(10,2) NOT NULL DEFAULT 0 CHECK (price_snapshot >= 0),
  quantity integer NOT NULL CHECK (quantity > 0 AND quantity <= 99),
  for_name text,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_staff_meals_register ON staff_meals(cash_register_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_staff_meals_business ON staff_meals(business_id, created_at DESC);

COMMENT ON TABLE staff_meals IS 'Producto que se come el personal: no es venta ni gasto de caja, pero descuenta inventario y sale en el reporte del turno.';

ALTER TABLE staff_meals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_meals_select" ON staff_meals;
CREATE POLICY "staff_meals_select" ON staff_meals
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));

-- Se registra en un turno ABIERTO del mismo negocio, a nombre de quien lo registra.
DROP POLICY IF EXISTS "staff_meals_insert" ON staff_meals;
CREATE POLICY "staff_meals_insert" ON staff_meals
  FOR INSERT WITH CHECK (
    created_by = auth.uid()
    AND business_id IN (
      SELECT business_id FROM business_memberships
      WHERE user_id = auth.uid() AND status = 'active' AND role IN ('OWNER', 'ADMIN', 'CASHIER')
    )
    AND EXISTS (
      SELECT 1 FROM cash_registers r
      WHERE r.id = cash_register_id AND r.business_id = staff_meals.business_id
        AND r.status = 'open' AND r.deleted_at IS NULL
    )
  );

-- Deshacer (borrado lógico) solo mientras el turno sigue abierto.
DROP POLICY IF EXISTS "staff_meals_update" ON staff_meals;
CREATE POLICY "staff_meals_update" ON staff_meals
  FOR UPDATE
  USING (
    business_id IN (
      SELECT business_id FROM business_memberships
      WHERE user_id = auth.uid() AND status = 'active' AND role IN ('OWNER', 'ADMIN', 'CASHIER')
    )
    AND EXISTS (SELECT 1 FROM cash_registers r WHERE r.id = cash_register_id AND r.status = 'open')
  )
  WITH CHECK (business_id IN (SELECT active_business_ids_for_user()));

-- El inventario deja de contar el producto como "tipo de movimiento" desconocido.
ALTER TABLE inventory_movements DROP CONSTRAINT IF EXISTS inventory_movements_type_check;
ALTER TABLE inventory_movements ADD CONSTRAINT inventory_movements_type_check
  CHECK (type IN ('manual_adjustment', 'purchase', 'auto_sale', 'waste', 'refund', 'void', 'staff_meal'));

-- Descuenta (o devuelve, si se deshace) el inventario de productos con control automático.
CREATE OR REPLACE FUNCTION staff_meal_inventory()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item_id uuid;
  v_delta numeric;
  v_reason text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.deleted_at IS NOT NULL THEN RETURN NEW; END IF;
    v_delta := -NEW.quantity;
    v_reason := 'Consumo del personal: ' || NEW.name_snapshot;
  ELSE
    IF NOT (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) THEN RETURN NEW; END IF;
    v_delta := NEW.quantity;
    v_reason := 'Consumo del personal deshecho: ' || NEW.name_snapshot;
  END IF;

  SELECT p.inventory_item_id INTO v_item_id
  FROM products p
  JOIN inventory_items ii ON ii.id = p.inventory_item_id
  WHERE p.id = NEW.product_id AND ii.track_mode = 'auto' AND ii.deleted_at IS NULL;

  IF v_item_id IS NULL THEN RETURN NEW; END IF;

  UPDATE inventory_items SET stock_current = stock_current + v_delta WHERE id = v_item_id;

  INSERT INTO inventory_movements (item_id, business_id, type, delta, reason, ref_entity_id, created_by)
  VALUES (v_item_id, NEW.business_id, 'staff_meal', v_delta, v_reason, NEW.id, NEW.created_by);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION staff_meal_inventory() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_staff_meal_inventory ON staff_meals;
CREATE TRIGGER trg_staff_meal_inventory
  AFTER INSERT OR UPDATE OF deleted_at ON staff_meals
  FOR EACH ROW EXECUTE FUNCTION staff_meal_inventory();

-- ── 3. Reporte de cierre: destinatarios y constancia ────────────────────────
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS report_phones text[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN wa_settings.report_phones IS 'Teléfonos (10 dígitos) que reciben por WhatsApp el reporte al cerrar el turno.';

ALTER TABLE cash_registers ADD COLUMN IF NOT EXISTS report_text text;
ALTER TABLE cash_registers ADD COLUMN IF NOT EXISTS report_sent_at timestamptz;
ALTER TABLE cash_registers ADD COLUMN IF NOT EXISTS report_sent_to jsonb;

-- ── 4. Resumen del turno ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION get_cash_register_summary(
  p_cash_register_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

REVOKE ALL ON FUNCTION get_cash_register_summary(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION get_cash_register_summary(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION get_cash_register_summary(uuid) TO authenticated, service_role;

-- ── 5. Cierre del turno (ahora con el sueldo retirado) ──────────────────────
DROP FUNCTION IF EXISTS close_cash_register(uuid, numeric, numeric, text, jsonb);

CREATE OR REPLACE FUNCTION close_cash_register(
  p_cash_register_id uuid,
  p_counted_cash numeric,
  p_keep_float_amount numeric,
  p_closing_notes text DEFAULT NULL,
  p_count_breakdown jsonb DEFAULT NULL,
  p_payroll_amount numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    IF v_role IS NULL OR (v_register.opened_by <> v_user_id AND v_role NOT IN ('OWNER', 'ADMIN')) THEN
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
$$;

REVOKE ALL ON FUNCTION close_cash_register(uuid, numeric, numeric, text, jsonb, numeric) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION close_cash_register(uuid, numeric, numeric, text, jsonb, numeric) FROM anon;
GRANT EXECUTE ON FUNCTION close_cash_register(uuid, numeric, numeric, text, jsonb, numeric) TO authenticated, service_role;

COMMIT;
