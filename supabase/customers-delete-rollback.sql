-- Reversa de customers-delete.sql: quita las funciones nuevas y restaura los avisos originales de orders.
-- No toca datos (los clientes ya eliminados no se recuperan).
BEGIN;
DROP FUNCTION IF EXISTS public.admin_delete_customer(uuid);
DROP FUNCTION IF EXISTS public.admin_delete_customer_address(uuid);

DROP TRIGGER IF EXISTS orders_updated_at ON public.orders;
CREATE TRIGGER orders_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
DROP FUNCTION IF EXISTS public.orders_touch_updated_at();

CREATE OR REPLACE FUNCTION public.orders_clear_wa_late()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.wa_late_at IS NOT DISTINCT FROM OLD.wa_late_at THEN
    NEW.wa_late_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
