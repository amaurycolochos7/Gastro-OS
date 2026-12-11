-- Extras / variantes por categoría (ej. Hamburguesas: "Extra queso +$15", "Doble carne +$30").
-- Aditiva e idempotente: solo crea una tabla nueva; no toca órdenes, pagos, folios ni inventario.
-- El extra elegido viaja en la línea de la orden: su precio se suma a price_snapshot y su nombre
-- va en notes ("+ Extra queso"), así cocina, tickets, reportes y WhatsApp lo muestran sin cambios.

CREATE TABLE IF NOT EXISTS product_extras (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  category_id uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  price numeric(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_product_extras_category
  ON product_extras(category_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_product_extras_business
  ON product_extras(business_id) WHERE deleted_at IS NULL;

ALTER TABLE product_extras ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_isolation" ON product_extras;
CREATE POLICY "tenant_isolation" ON product_extras
  FOR ALL USING (business_id IN (SELECT active_business_ids_for_user()))
  WITH CHECK (business_id IN (SELECT active_business_ids_for_user()));

NOTIFY pgrst, 'reload schema';
