-- ============================================================================
-- customers-admin.sql — apartado «Clientes»: direcciones escritas por el negocio.
--
-- ADITIVA y repetible. Se aplica DESPUÉS de order-steps.sql y ANTES de desplegar
-- la app que la usa; la app publicada sigue funcionando igual mientras tanto.
--   · customers.admin_edited_at           → el negocio escribió o revisó al cliente
--   · customer_addresses.admin_edited_at  → dirección escrita por el negocio
--   · customer_addresses.is_primary       → la que se propone primero
--   · customer_addresses.lat/lng/map_url  → ubicación (GPS del bot o enlace pegado)
--   · Lo que el negocio escribió NO se pisa con pedidos (nombre, referencia, ubicación).
--   · Corrige el error 27000 al poner teléfono a un cliente que existía sin él.
-- Reversa: supabase/customers-admin-rollback.sql (no borra datos).
-- ============================================================================
BEGIN;

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS admin_edited_at timestamptz;

ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS admin_edited_at timestamptz;
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false;
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS lat numeric(9,6);
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS lng numeric(9,6);
ALTER TABLE public.customer_addresses ADD COLUMN IF NOT EXISTS map_url text;

-- Ubicaciones que ya venían dentro de la referencia (pedidos del bot): se copian a las
-- columnas nuevas. La referencia no se toca.
UPDATE public.customer_addresses a
SET lat = m.g[1]::numeric, lng = m.g[2]::numeric
FROM (SELECT id, regexp_match(reference, 'maps\.google\.com/\?q=(-?[0-9]{1,2}\.[0-9]+),(-?[0-9]{1,3}\.[0-9]+)') AS g
      FROM public.customer_addresses WHERE lat IS NULL AND reference IS NOT NULL) m
WHERE m.id = a.id AND m.g IS NOT NULL AND abs(m.g[1]::numeric) <= 90 AND abs(m.g[2]::numeric) <= 180;

-- ── Registrar / actualizar el cliente de un pedido ─────────────────────────
CREATE OR REPLACE FUNCTION public.upsert_customer_from_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := nullif(btrim(NEW.customer_name), '');
  v_phone text := NEW.customer_phone;
  v_ref text := nullif(btrim(NEW.delivery_reference), '');
  v_geo text[];
  v_id uuid;
  v_is_new_order boolean := (TG_OP = 'INSERT');
BEGIN
  IF NEW.deleted_at IS NOT NULL OR (v_name IS NULL AND v_phone IS NULL) THEN
    RETURN NEW;
  END IF;

  IF v_phone IS NOT NULL THEN
    INSERT INTO customers AS c (business_id, name, phone, orders_count, last_order_at)
    VALUES (NEW.business_id, v_name, v_phone, 1, now())
    ON CONFLICT (business_id, phone) WHERE phone IS NOT NULL DO UPDATE
      SET name = CASE WHEN c.admin_edited_at IS NOT NULL AND c.name IS NOT NULL THEN c.name
                      ELSE coalesce(EXCLUDED.name, c.name) END,
          orders_count = c.orders_count + CASE WHEN v_is_new_order THEN 1 ELSE 0 END,
          last_order_at = now(),
          updated_at = now()
    RETURNING c.id INTO v_id;
    -- La fusión con el mismo nombre SIN teléfono va en el trigger AFTER (merge_customer_after_order):
    -- hacerla aquí tocaba la propia orden que se está guardando (error 27000).
  ELSE
    INSERT INTO customers AS c (business_id, name, phone, orders_count, last_order_at)
    VALUES (NEW.business_id, v_name, NULL, 1, now())
    ON CONFLICT (business_id, lower(btrim(name))) WHERE phone IS NULL DO UPDATE
      SET orders_count = c.orders_count + CASE WHEN v_is_new_order THEN 1 ELSE 0 END,
          last_order_at = now(),
          updated_at = now()
    RETURNING c.id INTO v_id;
  END IF;

  NEW.customer_id := v_id;

  IF nullif(btrim(NEW.delivery_address), '') IS NOT NULL THEN
    v_geo := regexp_match(v_ref, 'maps\.google\.com/\?q=(-?[0-9]{1,2}\.[0-9]+),(-?[0-9]{1,3}\.[0-9]+)');
    IF v_geo IS NOT NULL AND (abs(v_geo[1]::numeric) > 90 OR abs(v_geo[2]::numeric) > 180) THEN v_geo := NULL; END IF;
    INSERT INTO customer_addresses AS a (customer_id, business_id, address, reference, lat, lng)
    VALUES (v_id, NEW.business_id, btrim(NEW.delivery_address), v_ref, v_geo[1]::numeric, v_geo[2]::numeric)
    ON CONFLICT (customer_id, lower(btrim(address))) DO UPDATE
      SET reference = CASE WHEN a.admin_edited_at IS NOT NULL THEN a.reference
                           ELSE coalesce(EXCLUDED.reference, a.reference) END,
          -- En lo escrito por el negocio solo se completa la ubicación si no tenía ninguna.
          lat = CASE WHEN a.admin_edited_at IS NOT NULL AND (a.lat IS NOT NULL OR a.map_url IS NOT NULL) THEN a.lat
                     ELSE coalesce(EXCLUDED.lat, a.lat) END,
          lng = CASE WHEN a.admin_edited_at IS NOT NULL AND (a.lng IS NOT NULL OR a.map_url IS NOT NULL) THEN a.lng
                     ELSE coalesce(EXCLUDED.lng, a.lng) END,
          uses = a.uses + 1,
          last_used_at = now();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_customer_from_order() FROM PUBLIC, anon;

-- ── Fusión: el nombre que existía sin teléfono pasa al cliente con teléfono ─
CREATE OR REPLACE FUNCTION public.merge_customer_after_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := nullif(btrim(NEW.customer_name), '');
  v_old record;
BEGIN
  IF NEW.deleted_at IS NOT NULL OR v_name IS NULL OR NEW.customer_phone IS NULL OR NEW.customer_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT id, orders_count INTO v_old FROM customers
  WHERE business_id = NEW.business_id AND phone IS NULL AND lower(btrim(name)) = lower(v_name) AND id <> NEW.customer_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  UPDATE orders SET customer_id = NEW.customer_id WHERE customer_id = v_old.id;
  UPDATE customers SET orders_count = orders_count + coalesce(v_old.orders_count, 0) WHERE id = NEW.customer_id;

  -- Dirección repetida en ambos: si la del nombre sin teléfono la escribió el negocio, manda esa.
  UPDATE customer_addresses t
  SET reference = o.reference, lat = coalesce(o.lat, t.lat), lng = coalesce(o.lng, t.lng),
      map_url = coalesce(o.map_url, t.map_url), admin_edited_at = o.admin_edited_at,
      is_primary = t.is_primary OR (o.is_primary AND NOT EXISTS (SELECT 1 FROM customer_addresses p WHERE p.customer_id = NEW.customer_id AND p.is_primary))
  FROM customer_addresses o
  WHERE o.customer_id = v_old.id AND t.customer_id = NEW.customer_id
    AND lower(btrim(t.address)) = lower(btrim(o.address))
    AND o.admin_edited_at IS NOT NULL AND t.admin_edited_at IS NULL;

  UPDATE customer_addresses ca
  SET customer_id = NEW.customer_id,
      is_primary = ca.is_primary AND NOT EXISTS (SELECT 1 FROM customer_addresses p WHERE p.customer_id = NEW.customer_id AND p.is_primary)
  WHERE ca.customer_id = v_old.id
    AND NOT EXISTS (SELECT 1 FROM customer_addresses x WHERE x.customer_id = NEW.customer_id AND lower(btrim(x.address)) = lower(btrim(ca.address)));
  DELETE FROM customers WHERE id = v_old.id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.merge_customer_after_order() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_orders_merge_customer ON public.orders;
CREATE TRIGGER trg_orders_merge_customer
  AFTER INSERT OR UPDATE OF customer_name, customer_phone, delivery_address, delivery_reference ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.merge_customer_after_order();

-- ── Escritura desde el apartado «Clientes» (solo dueño y administrador) ────
-- El cajero sigue sin permiso de escritura: solo lee (RLS) para vender.
CREATE OR REPLACE FUNCTION public.admin_save_customer(p_business_id uuid, p_id uuid, p_name text, p_phone text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := nullif(left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 60), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_other text;
  v_id uuid;
BEGIN
  IF coalesce(pos_role(p_business_id), '') NOT IN ('OWNER', 'ADMIN') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  END IF;
  IF v_phone IS NOT NULL AND v_phone !~ '^[0-9]{10}$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'BAD_PHONE');
  END IF;
  IF v_name IS NULL AND v_phone IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'EMPTY');
  END IF;

  IF v_phone IS NOT NULL THEN
    SELECT coalesce(name, '') INTO v_other FROM customers
    WHERE business_id = p_business_id AND phone = v_phone AND id IS DISTINCT FROM p_id;
    IF FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'PHONE_TAKEN', 'other', v_other); END IF;
  ELSIF EXISTS (SELECT 1 FROM customers WHERE business_id = p_business_id AND phone IS NULL
                AND lower(btrim(name)) = lower(v_name) AND id IS DISTINCT FROM p_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NAME_TAKEN');
  END IF;

  BEGIN
    IF p_id IS NULL THEN
      INSERT INTO customers (business_id, name, phone, admin_edited_at)
      VALUES (p_business_id, v_name, v_phone, now()) RETURNING id INTO v_id;
    ELSE
      UPDATE customers SET name = v_name, phone = v_phone, admin_edited_at = now(), updated_at = now()
      WHERE id = p_id AND business_id = p_business_id RETURNING id INTO v_id;
      IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    -- Carrera: alguien lo registró entre la revisión y el guardado.
    RETURN jsonb_build_object('ok', false, 'code', CASE WHEN v_phone IS NULL THEN 'NAME_TAKEN' ELSE 'PHONE_TAKEN' END);
  END;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_save_customer_address(
  p_customer_id uuid, p_id uuid, p_address text, p_reference text, p_map_url text, p_lat numeric, p_lng numeric, p_primary boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_biz uuid;
  v_address text := nullif(left(btrim(regexp_replace(coalesce(p_address, ''), '\s+', ' ', 'g')), 200), '');
  v_ref text := nullif(left(btrim(coalesce(p_reference, '')), 300), '');
  v_url text := nullif(btrim(coalesce(p_map_url, '')), '');
  v_id uuid;
BEGIN
  SELECT business_id INTO v_biz FROM customers WHERE id = p_customer_id;
  IF v_biz IS NULL OR coalesce(pos_role(v_biz), '') NOT IN ('OWNER', 'ADMIN') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'FORBIDDEN');
  END IF;
  IF v_address IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'EMPTY'); END IF;
  IF v_url IS NOT NULL AND (v_url !~ '^https://[^[:space:]]+$' OR length(v_url) > 500) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'BAD_URL');
  END IF;
  IF (p_lat IS NULL) <> (p_lng IS NULL) OR abs(coalesce(p_lat, 0)) > 90 OR abs(coalesce(p_lng, 0)) > 180 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'BAD_URL');
  END IF;

  BEGIN
    IF p_id IS NULL THEN
      INSERT INTO customer_addresses (customer_id, business_id, address, reference, map_url, lat, lng, admin_edited_at, uses)
      VALUES (p_customer_id, v_biz, v_address, v_ref, v_url, p_lat, p_lng, now(), 0) RETURNING id INTO v_id;
    ELSE
      UPDATE customer_addresses
      SET address = v_address, reference = v_ref, map_url = v_url, lat = p_lat, lng = p_lng, admin_edited_at = now()
      WHERE id = p_id AND customer_id = p_customer_id RETURNING id INTO v_id;
      IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND'); END IF;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE_ADDRESS');
  END;

  IF coalesce(p_primary, false) THEN
    UPDATE customer_addresses SET is_primary = (id = v_id) WHERE customer_id = p_customer_id;
  ELSE
    UPDATE customer_addresses SET is_primary = false WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_save_customer(uuid, uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_customer_address(uuid, uuid, text, text, text, numeric, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_customer(uuid, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_customer_address(uuid, uuid, text, text, text, numeric, numeric, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
