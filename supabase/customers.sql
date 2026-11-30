-- =============================================================================
-- Clientes frecuentes (registro automático desde los pedidos)
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/customers.sql
--
-- Cada vez que se guarda un pedido con nombre y/o teléfono, un trigger registra (o actualiza)
-- al cliente y su dirección de entrega. En el POS, al escribir parte del nombre o del teléfono,
-- aparece el cliente; al elegirlo se llenan nombre/teléfono y se puede escoger una dirección
-- anterior u otra nueva.
--
-- Identidad del cliente: por TELÉFONO si lo hay (un número = una persona); si el pedido no trae
-- teléfono, por NOMBRE (sin distinguir mayúsculas/acentos aproximados: lower + trim).
-- El navegador solo LEE (RLS); escribe únicamente el trigger (SECURITY DEFINER).
-- =============================================================================

CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text,
  phone text CHECK (phone IS NULL OR phone ~ '^[0-9]{10}$'),
  orders_count integer NOT NULL DEFAULT 0,
  last_order_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  CHECK (name IS NOT NULL OR phone IS NOT NULL)
);

-- Un teléfono = un cliente por negocio. Sin teléfono: un nombre = un cliente.
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_phone ON customers(business_id, phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_name_nophone ON customers(business_id, lower(btrim(name))) WHERE phone IS NULL;
CREATE INDEX IF NOT EXISTS idx_customers_recent ON customers(business_id, last_order_at DESC);

CREATE TABLE IF NOT EXISTS customer_addresses (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  address text NOT NULL,
  reference text,
  uses integer NOT NULL DEFAULT 1,
  last_used_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_addresses ON customer_addresses(customer_id, lower(btrim(address)));

ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers(id) ON DELETE SET NULL;

ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_addresses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "customers_select" ON customers;
CREATE POLICY "customers_select" ON customers
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));
DROP POLICY IF EXISTS "customer_addresses_select" ON customer_addresses;
CREATE POLICY "customer_addresses_select" ON customer_addresses
  FOR SELECT USING (business_id IN (SELECT active_business_ids_for_user()));
-- Sin políticas de escritura: solo el trigger escribe.

-- ── Registrar / actualizar el cliente de un pedido ─────────────────────────
-- BEFORE: así puede dejar orders.customer_id puesto en la misma fila.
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

REVOKE ALL ON FUNCTION upsert_customer_from_order() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_orders_upsert_customer ON orders;
CREATE TRIGGER trg_orders_upsert_customer
  BEFORE INSERT OR UPDATE OF customer_name, customer_phone, delivery_address, delivery_reference ON orders
  FOR EACH ROW EXECUTE FUNCTION upsert_customer_from_order();

-- ── Llenado inicial con los pedidos que ya existen ─────────────────────────
-- Re-guardar los campos dispara el trigger y arma clientes/direcciones con lo histórico.
-- (Idempotente: si se corre otra vez, solo vuelve a contar; por eso se limita a pedidos sin cliente.)
UPDATE orders SET customer_name = customer_name
WHERE customer_id IS NULL AND deleted_at IS NULL
  AND (nullif(btrim(customer_name), '') IS NOT NULL OR customer_phone IS NOT NULL);

-- Conteo y última visita reales (el llenado anterior pasa por UPDATE y no suma pedidos).
UPDATE customers c SET
  orders_count = s.n,
  last_order_at = s.last_at
FROM (SELECT customer_id, count(*) AS n, max(created_at) AS last_at
      FROM orders WHERE customer_id IS NOT NULL AND deleted_at IS NULL GROUP BY customer_id) s
WHERE s.customer_id = c.id;

NOTIFY pgrst, 'reload schema';

SELECT 'clientes' AS que, count(*) FROM customers
UNION ALL SELECT 'direcciones', count(*) FROM customer_addresses;
