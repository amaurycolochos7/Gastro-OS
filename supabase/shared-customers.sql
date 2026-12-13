-- =============================================================================
-- Clientes compartidos entre sucursales
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy:
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres < supabase/shared-customers.sql
--
-- Una sucursal con `businesses.customers_source_id` apuntando a otro negocio NO tiene clientes
-- propios: lee y escribe los del negocio "fuente". Así Burger Club y Burger Club Centro comparten
-- clientes y direcciones (lo que se registra en una aparece en la otra). Ventas, caja, folios e
-- inventario siguen separados: solo los clientes se comparten.
-- =============================================================================

ALTER TABLE businesses ADD COLUMN IF NOT EXISTS customers_source_id uuid REFERENCES businesses(id) ON DELETE SET NULL;
DO $$ BEGIN
  ALTER TABLE businesses ADD CONSTRAINT businesses_customers_source_not_self CHECK (customers_source_id IS NULL OR customers_source_id <> id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Negocios cuyos clientes puede ver el usuario: los suyos y los de su(s) negocio(s) fuente.
CREATE OR REPLACE FUNCTION customer_business_ids_for_user()
RETURNS SETOF uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT x FROM active_business_ids_for_user() x
  UNION
  SELECT b.customers_source_id FROM businesses b
  WHERE b.id IN (SELECT active_business_ids_for_user()) AND b.customers_source_id IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION customer_business_ids_for_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION customer_business_ids_for_user() TO authenticated;

DROP POLICY IF EXISTS "customers_select" ON customers;
CREATE POLICY "customers_select" ON customers
  FOR SELECT USING (business_id IN (SELECT customer_business_ids_for_user()));
DROP POLICY IF EXISTS "customer_addresses_select" ON customer_addresses;
CREATE POLICY "customer_addresses_select" ON customer_addresses
  FOR SELECT USING (business_id IN (SELECT customer_business_ids_for_user()));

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
  -- Negocio dueño de los clientes: el propio, o el "fuente" si esta sucursal los comparte.
  v_cb uuid := coalesce((SELECT customers_source_id FROM businesses WHERE id = NEW.business_id), NEW.business_id);
BEGIN
  IF NEW.deleted_at IS NOT NULL OR (v_name IS NULL AND v_phone IS NULL) THEN
    RETURN NEW;
  END IF;

  IF v_phone IS NOT NULL THEN
    INSERT INTO customers (business_id, name, phone, orders_count, last_order_at)
    VALUES (v_cb, v_name, v_phone, 1, now())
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
        WHERE business_id = v_cb AND phone IS NULL AND lower(btrim(name)) = lower(v_name);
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
    VALUES (v_cb, v_name, NULL, 1, now())
    ON CONFLICT (business_id, lower(btrim(name))) WHERE phone IS NULL DO UPDATE
      SET orders_count = customers.orders_count + CASE WHEN v_is_new_order THEN 1 ELSE 0 END,
          last_order_at = now(),
          updated_at = now()
    RETURNING id INTO v_id;
  END IF;

  NEW.customer_id := v_id;

  IF nullif(btrim(NEW.delivery_address), '') IS NOT NULL THEN
    INSERT INTO customer_addresses (customer_id, business_id, address, reference)
    VALUES (v_id, v_cb, btrim(NEW.delivery_address), nullif(btrim(NEW.delivery_reference), ''))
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
