-- ============================================================================
-- customers-delete.sql — eliminar clientes y direcciones desde «Clientes».
--
-- ADITIVA y repetible. Se aplica DESPUÉS de customers-admin.sql y ANTES de la app que la usa.
--   · admin_delete_customer / admin_delete_customer_address (solo OWNER/ADMIN del negocio).
--   · Los pedidos NO se borran ni se alteran: orders.customer_id es ON DELETE SET NULL y el
--     pedido conserva su copia de nombre, teléfono y dirección. Para que ese desvínculo no
--     toque nada más, los avisos «updated_at» y «wa_late_at» de orders se saltan los cambios
--     donde solo cambia customer_id.
--   · Si el cliente vuelve a pedir, el trigger lo crea de nuevo como cliente nuevo.
-- Reversa: supabase/customers-delete-rollback.sql
-- ============================================================================
BEGIN;

-- (is_paid es columna generada: en un BEFORE aún no está calculada, por eso se excluye.)
-- Cambio que solo desvincula al cliente (customer_id): no cuenta como edición del pedido.
CREATE OR REPLACE FUNCTION public.orders_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
     AND (to_jsonb(NEW) - 'customer_id' - 'is_paid') = (to_jsonb(OLD) - 'customer_id' - 'is_paid') THEN
    RETURN NEW;
  END IF;
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS orders_updated_at ON public.orders;
CREATE TRIGGER orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.orders_touch_updated_at();

CREATE OR REPLACE FUNCTION public.orders_clear_wa_late()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.customer_id IS DISTINCT FROM OLD.customer_id
     AND (to_jsonb(NEW) - 'customer_id' - 'is_paid') = (to_jsonb(OLD) - 'customer_id' - 'is_paid') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.wa_late_at IS NOT DISTINCT FROM OLD.wa_late_at THEN
    NEW.wa_late_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_customer(p_customer_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_biz uuid;
  v_orders integer;
BEGIN
  SELECT business_id INTO v_biz FROM customers WHERE id = p_customer_id;
  IF v_biz IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); END IF;
  IF coalesce(pos_role(v_biz), '') NOT IN ('OWNER', 'ADMIN') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  END IF;
  SELECT count(*) INTO v_orders FROM orders WHERE customer_id = p_customer_id;
  -- Sus direcciones se van con él (cascada); los pedidos solo pierden el vínculo.
  DELETE FROM customers WHERE id = p_customer_id AND business_id = v_biz;
  RETURN jsonb_build_object('ok', true, 'orders', v_orders);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_customer_address(p_address_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_biz uuid;
BEGIN
  SELECT business_id INTO v_biz FROM customer_addresses WHERE id = p_address_id;
  IF v_biz IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); END IF;
  IF coalesce(pos_role(v_biz), '') NOT IN ('OWNER', 'ADMIN') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  END IF;
  DELETE FROM customer_addresses WHERE id = p_address_id AND business_id = v_biz;
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_customer(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_delete_customer_address(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_customer(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_customer_address(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
