-- Reporte de ventas por periodo (cualquier rango de fechas, hora de México).
-- Reemplaza los cálculos en el navegador de Reportes y Analítica.
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/sales-report.sql
--
-- Reglas:
--  * Ingresos = pagos 'paid' sin borrar, por fecha de cobro (paid_at) en America/Mexico_City.
--  * Productos = renglones de las órdenes cobradas; cada orden cuenta UNA vez, en el día de su primer cobro
--    (un cobro dividido en dos pagos ya no duplica unidades).
--  * Incluye el menú activo con 0 ventas para poder ver "cuántos gansitos" aunque sean cero.

CREATE OR REPLACE FUNCTION get_sales_report(
  p_business_id uuid,
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
    SELECT p.order_id, p.amount, p.method, (p.paid_at AT TIME ZONE v_tz)::date AS d
      FROM payments p
     WHERE p.business_id = p_business_id AND p.status = 'paid' AND p.deleted_at IS NULL AND p.paid_at IS NOT NULL
       AND (p.paid_at AT TIME ZONE v_tz)::date BETWEEN v_prev_from AND p_to;

  SELECT COALESCE(SUM(amount), 0) INTO v_revenue FROM _rp WHERE d BETWEEN p_from AND p_to;
  SELECT COALESCE(SUM(amount), 0) INTO v_prev_revenue FROM _rp WHERE d BETWEEN v_prev_from AND v_prev_to;

  -- Cada orden en el día de su primer cobro
  CREATE TEMP TABLE _ro ON COMMIT DROP AS
    SELECT order_id, MIN(d) AS d FROM _rp GROUP BY order_id;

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
    'products', v_products,
    'previous', jsonb_build_object('from', v_prev_from, 'to', v_prev_to, 'revenue', v_prev_revenue, 'orders', v_prev_orders)
  );
END;
$$;

REVOKE ALL ON FUNCTION get_sales_report(uuid, date, date) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION get_sales_report(uuid, date, date) FROM anon;
GRANT EXECUTE ON FUNCTION get_sales_report(uuid, date, date) TO authenticated;
