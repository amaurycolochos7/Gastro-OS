-- =============================================================================
-- S4 · apply_inventory_movement: el actor debe ser el usuario de la sesión
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/inventory-actor-guard.sql
--
-- Antes: la función (SECURITY DEFINER, EXECUTE para authenticated) validaba el rol de
-- p_actor_user_id, un valor que manda el cliente. Ahora se rechaza si no coincide con auth.uid().
-- Misma firma, mismos permisos; la pantalla de Inventario manda siempre el usuario de la sesión.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION apply_inventory_movement(
  p_item_id uuid,
  p_business_id uuid,
  p_type text,
  p_delta numeric,
  p_reason text,
  p_actor_user_id uuid,
  p_ref_order_id uuid DEFAULT NULL
)
RETURNS jsonb AS $$
DECLARE
  v_item_business_id uuid;
  v_stock_min numeric;
  v_new_stock numeric;
  v_movement_id uuid;
  v_user_role text;
BEGIN
  SELECT business_id, stock_min INTO v_item_business_id, v_stock_min
  FROM inventory_items
  WHERE id = p_item_id
  FOR UPDATE;

  IF v_item_business_id IS NULL THEN
    RAISE EXCEPTION 'Item no encontrado: %', p_item_id;
  END IF;

  -- Seguridad: el actor debe ser quien llama. Sin esto, cualquiera podía mandar el UUID de otra
  -- persona y mover inventario de un negocio ajeno. Solo se exceptúan service_role y una sesión
  -- directa de administrador de la base (psql); anon ya no tiene EXECUTE.
  IF p_actor_user_id IS DISTINCT FROM auth.uid()
     AND coalesce(auth.role(), '') <> 'service_role'
     AND session_user NOT IN ('postgres', 'supabase_admin') THEN
    RAISE EXCEPTION 'El usuario del movimiento no coincide con la sesión';
  END IF;

  IF v_item_business_id != p_business_id THEN
    RAISE EXCEPTION 'Item no pertenece al negocio especificado';
  END IF;

  SELECT role INTO v_user_role
  FROM business_memberships
  WHERE user_id = p_actor_user_id AND business_id = v_item_business_id;

  IF v_user_role IS NULL THEN
    RAISE EXCEPTION 'Usuario no tiene acceso a este negocio';
  END IF;

  IF p_type = 'auto_sale' THEN
    IF v_user_role NOT IN ('CASHIER', 'ADMIN', 'OWNER') THEN
      RAISE EXCEPTION 'Rol % no puede ejecutar auto_sale', v_user_role;
    END IF;
  ELSE
    IF v_user_role NOT IN ('INVENTORY', 'ADMIN', 'OWNER') THEN
      RAISE EXCEPTION 'Rol % no puede ejecutar %', v_user_role, p_type;
    END IF;
  END IF;

  UPDATE inventory_items
  SET stock_current = stock_current + p_delta
  WHERE id = p_item_id
  RETURNING stock_current INTO v_new_stock;

  INSERT INTO inventory_movements (
    item_id, business_id, type, delta, reason,
    ref_entity_type, ref_entity_id, created_by
  ) VALUES (
    p_item_id, v_item_business_id, p_type, p_delta, p_reason,
    CASE WHEN p_ref_order_id IS NOT NULL THEN 'order' END,
    p_ref_order_id, p_actor_user_id
  )
  RETURNING id INTO v_movement_id;

  INSERT INTO audit_logs (
    business_id, actor_user_id, action, entity, entity_id, metadata
  ) VALUES (
    v_item_business_id, p_actor_user_id, 'update', 'inventory', p_item_id,
    jsonb_build_object(
      'type', p_type,
      'delta', p_delta,
      'new_stock', v_new_stock,
      'movement_id', v_movement_id,
      'actor_role', v_user_role
    )
  );

  RETURN jsonb_build_object(
    'success', true,
    'new_stock', v_new_stock,
    'movement_id', v_movement_id,
    'is_low', v_new_stock <= v_stock_min
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION apply_inventory_movement FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION apply_inventory_movement FROM anon;
GRANT EXECUTE ON FUNCTION apply_inventory_movement TO authenticated;

COMMIT;
