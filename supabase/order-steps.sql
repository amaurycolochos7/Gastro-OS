-- ============================================================================
-- order-steps.sql — «Regresar» un pedido que se marcó como entregado por error.
--
-- El resto de los pasos (preparando ↔ listo, salió ↔ sin salir) ya se pueden
-- corregir; un pedido terminado (CLOSED) no, porque el candado lo impide. Esta
-- función lo regresa a «listo» sin tocar dinero, inventario ni productos, solo
-- dentro del turno de caja abierto, y lo deja en la bitácora.
--
-- Se aplica DESPUÉS de order-edits.sql y ANTES de desplegar la app que lo usa. Repetible.
-- Reversa: supabase/order-steps-rollback.sql
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.pos_reopen_order(p_order uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o record;
  v_role text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM orders WHERE id = p_order FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orden no encontrada'; END IF;
  v_role := pos_role(o.business_id);
  IF v_role IS NULL OR v_role NOT IN ('OWNER', 'ADMIN', 'CASHIER')
     OR o.branch_id NOT IN (SELECT accessible_branch_ids_for_user()) THEN
    RAISE EXCEPTION 'No tienes permiso para regresar pedidos' USING ERRCODE = '42501';
  END IF;
  IF o.status <> 'CLOSED' THEN RETURN; END IF;  -- ya regresado: reenviar no hace nada
  IF NOT EXISTS (
       SELECT 1 FROM cash_registers c WHERE c.business_id = o.business_id AND c.branch_id = o.branch_id
          AND c.status = 'open' AND c.deleted_at IS NULL
          AND (o.created_at >= c.opened_at OR EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.cash_register_id = c.id))) THEN
    RAISE EXCEPTION 'Ese pedido es de un turno anterior: ya no se puede regresar';
  END IF;
  UPDATE orders SET status = 'READY', updated_at = now() WHERE id = o.id;
  INSERT INTO audit_logs (business_id, actor_user_id, action, entity, entity_id, metadata)
  VALUES (o.business_id, auth.uid(), 'order_reopen', 'order', o.id, jsonb_build_object('folio', o.folio));
END $$;
REVOKE EXECUTE ON FUNCTION public.pos_reopen_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_reopen_order(uuid) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
