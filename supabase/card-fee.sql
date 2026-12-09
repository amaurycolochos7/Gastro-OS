-- Comisión de la terminal (Mercado Pago) que el negocio absorbe en los pagos con tarjeta.
-- Solo informativa: se muestra en el cierre de turno; NO cambia lo que paga el cliente,
-- ni el efectivo esperado, ni los totales de venta.
-- Aplicar en el Postgres del stack (idempotente):
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/card-fee.sql

ALTER TABLE businesses
  ADD COLUMN IF NOT EXISTS card_fee_percent     numeric(5,2) NOT NULL DEFAULT 3.50,
  ADD COLUMN IF NOT EXISTS card_fee_vat_percent numeric(5,2) NOT NULL DEFAULT 16.00;

DO $$ BEGIN
  ALTER TABLE businesses ADD CONSTRAINT businesses_card_fee_range
    CHECK (card_fee_percent BETWEEN 0 AND 20 AND card_fee_vat_percent BETWEEN 0 AND 30);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMENT ON COLUMN businesses.card_fee_percent IS 'Comisión de la terminal por pago con tarjeta (%), sin IVA. Mercado Pago Point: 3.50';
COMMENT ON COLUMN businesses.card_fee_vat_percent IS 'IVA que se cobra sobre la comisión (%). México: 16';

CREATE OR REPLACE FUNCTION set_card_fee(
  p_business_id uuid,
  p_percent numeric,
  p_vat_percent numeric
)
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

  IF p_percent IS NULL OR p_percent < 0 OR p_percent > 20 OR p_vat_percent IS NULL OR p_vat_percent < 0 OR p_vat_percent > 30 THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID', 'message', 'Revisa los porcentajes');
  END IF;

  UPDATE businesses
     SET card_fee_percent = round(p_percent, 2), card_fee_vat_percent = round(p_vat_percent, 2)
   WHERE id = p_business_id;

  RETURN jsonb_build_object('success', true, 'code', 'CARD_FEE_UPDATED');

EXCEPTION
  WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNKNOWN', 'message', SQLERRM);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION set_card_fee(uuid, numeric, numeric) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION set_card_fee(uuid, numeric, numeric) FROM anon;
GRANT EXECUTE ON FUNCTION set_card_fee(uuid, numeric, numeric) TO authenticated;
