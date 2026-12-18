-- Reversa de customers-admin.sql: quita las funciones nuevas y restaura el registro de clientes anterior.
-- NO borra columnas ni datos (la app anterior las ignora). Nota: vuelve el error 27000 de la versión anterior.
BEGIN;
DROP TRIGGER IF EXISTS trg_orders_merge_customer ON public.orders;
DROP FUNCTION IF EXISTS public.merge_customer_after_order();
DROP FUNCTION IF EXISTS public.admin_save_customer(uuid, uuid, text, text);
DROP FUNCTION IF EXISTS public.admin_save_customer_address(uuid, uuid, text, text, text, numeric, numeric, boolean);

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

NOTIFY pgrst, 'reload schema';
COMMIT;
