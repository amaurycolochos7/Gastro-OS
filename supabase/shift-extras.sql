-- =============================================================================
-- Cierre de turno: extras vendidos (tocino, piña…) con su importe
-- =============================================================================
-- Idempotente. Solo AGREGA una función de consulta; no toca get_cash_register_summary ni el cuadre:
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres < supabase/shift-extras.sql
--
-- Los extras no se guardan en una tabla aparte: viajan en order_items.notes ("+ Tocino, + Piña · sin cebolla" desde el POS,
-- "Extras: Quesillo, Tocino · nota" desde el menú en línea) y su precio ya va sumado en price_snapshot. Esta función los
-- separa para el reporte: por categoría, cuántos extras de cada uno se vendieron y cuánto suman, y cuánto de cada
-- producto es de extras (para mostrar el importe del producto sin ellos). El precio del extra es el vigente en el catálogo.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_shift_extras(p_cash_register_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_register record;
  v_result jsonb;
BEGIN
  SELECT * INTO v_register FROM cash_registers WHERE id = p_cash_register_id;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;

  IF coalesce(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin')
     AND NOT EXISTS (
       SELECT 1 FROM business_memberships
       WHERE user_id = auth.uid() AND business_id = v_register.business_id AND status = 'active'
         AND v_register.branch_id IN (SELECT accessible_branch_ids_for_user())
     ) THEN
    RAISE EXCEPTION 'Sin acceso a esta caja';
  END IF;

  WITH lines AS (
    SELECT COALESCE(c.name, 'Otros') AS cat, c.id AS cat_id, oi.name_snapshot AS pname, oi.quantity AS q, oi.notes
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id AND o.deleted_at IS NULL AND o.status <> 'CANCELLED'
    LEFT JOIN products p ON p.id = oi.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE oi.notes IS NOT NULL
      AND (oi.notes LIKE '+ %' OR oi.notes LIKE 'Extras: %')
      AND EXISTS (
        SELECT 1 FROM payments pay
        WHERE pay.order_id = o.id AND pay.cash_register_id = p_cash_register_id AND pay.status = 'paid'
      )
  ),
  parsed AS (
    SELECT l.cat, l.cat_id, l.pname, l.q, btrim(e.ename) AS ename
    FROM lines l,
    LATERAL regexp_split_to_table(
      regexp_replace(regexp_replace(split_part(l.notes, ' · ', 1), '^\+ ', ''), '^Extras: ', ''),
      ', (\+ )?'
    ) AS e(ename)
    WHERE btrim(e.ename) <> ''
  ),
  priced AS (
    SELECT pr.cat, pr.pname, pr.ename, pr.q,
           pr.q * COALESCE((
             SELECT pe.price FROM product_extras pe
             WHERE pe.business_id = v_register.business_id AND pe.category_id = pr.cat_id
               AND lower(btrim(pe.name)) = lower(pr.ename)
             ORDER BY (pe.deleted_at IS NULL) DESC, pe.active DESC, pe.created_at DESC
             LIMIT 1
           ), 0) AS amt
    FROM parsed pr
  ),
  per_extra AS (
    SELECT cat, jsonb_agg(jsonb_build_object('name', ename, 'qty', qty, 'amount', amount) ORDER BY qty DESC, ename) AS extras
    FROM (SELECT cat, ename, SUM(q)::integer AS qty, SUM(amt) AS amount FROM priced GROUP BY cat, ename) x
    GROUP BY cat
  ),
  per_item AS (
    SELECT cat, jsonb_agg(jsonb_build_object('name', pname, 'extras_amount', amount)) AS items
    FROM (SELECT cat, pname, SUM(amt) AS amount FROM priced GROUP BY cat, pname) y
    GROUP BY cat
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('category', pe.cat, 'extras', pe.extras, 'items', COALESCE(pi.items, '[]'::jsonb))), '[]'::jsonb)
  INTO v_result
  FROM per_extra pe LEFT JOIN per_item pi ON pi.cat = pe.cat;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_shift_extras(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shift_extras(uuid) TO authenticated, service_role;
