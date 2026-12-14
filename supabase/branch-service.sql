-- =============================================================================
-- Sucursales: WhatsApp único por negocio + servicio «Aquí» opcional
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted ANTES de desplegar la app:
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres < supabase/branch-service.sql
--
--   · businesses.dine_in_enabled: el negocio vende «Aquí» (en local). Apagado: el POS solo ofrece
--     Para llevar y Domicilio (p. ej. Burger Club, en todas sus sucursales).
--   · set_dine_in_enabled(): solo el dueño lo cambia.
--   · branches.whatsapp_orders: el WhatsApp es uno solo por negocio; todas las sucursales reciben y
--     mandan por él. La columna se conserva pero siempre es true (ya no se configura por sucursal).
-- =============================================================================

ALTER TABLE businesses ADD COLUMN IF NOT EXISTS dine_in_enabled boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN businesses.dine_in_enabled IS 'Vende «Aquí» (en local). false: solo Para llevar y Domicilio.';

CREATE OR REPLACE FUNCTION set_dine_in_enabled(p_business_id uuid, p_enabled boolean)
RETURNS jsonb AS $$
DECLARE
  v_user_id uuid;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'code', 'AUTH_ERROR', 'message', 'No autenticado');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM business_memberships
    WHERE business_id = p_business_id AND user_id = v_user_id AND role = 'OWNER' AND status = 'active'
  ) THEN
    RETURN jsonb_build_object('success', false, 'code', 'FORBIDDEN', 'message', 'No eres dueño de este negocio');
  END IF;

  UPDATE businesses SET dine_in_enabled = p_enabled WHERE id = p_business_id;

  RETURN jsonb_build_object('success', true, 'code', 'DINE_IN_SETTING_UPDATED', 'dine_in_enabled', p_enabled);
EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNKNOWN', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION set_dine_in_enabled FROM PUBLIC;
GRANT EXECUTE ON FUNCTION set_dine_in_enabled TO authenticated;

-- WhatsApp único por negocio
ALTER TABLE branches ALTER COLUMN whatsapp_orders SET DEFAULT true;
UPDATE branches SET whatsapp_orders = true WHERE whatsapp_orders IS DISTINCT FROM true;
