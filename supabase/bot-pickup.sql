-- =============================================================================
-- Bot de WhatsApp: puntos para recoger (varios lugares), tiempo de preparación y aviso de dónde recoger
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted ANTES de desplegar la app
-- (haz antes un pg_dump de respaldo, ver docs/DESPLIEGUE-WHATSAPP-IMPRESION.md):
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres < supabase/bot-pickup.sql
--
--   · wa_settings.bot_pickup_points: lugares donde se puede recoger y si hoy están abiertos
--       [{ "id": "centro", "name": "Centro", "description": "Combi en el centro, frente a…", "open": true }]
--     Vacío = el negocio tiene un solo lugar y el bot dice «en el local» como siempre.
--   · wa_settings.bot_eta: lo que el bot contesta si le preguntan cuánto tarda («20 a 25 minutos»).
--   · orders.pickup_point / pickup_notified_at: a qué punto pasará el cliente y cuándo se le avisó.
--     Una orden de WhatsApp para recoger sin pickup_notified_at le pide al cajero «Avisar dónde recoger».
-- =============================================================================

ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_pickup_points jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_eta text;

ALTER TABLE wa_settings DROP CONSTRAINT IF EXISTS wa_settings_bot_pickup_points_shape;
ALTER TABLE wa_settings ADD CONSTRAINT wa_settings_bot_pickup_points_shape
  CHECK (jsonb_typeof(bot_pickup_points) = 'array' AND jsonb_array_length(bot_pickup_points) <= 6);
ALTER TABLE wa_settings DROP CONSTRAINT IF EXISTS wa_settings_bot_eta_len;
ALTER TABLE wa_settings ADD CONSTRAINT wa_settings_bot_eta_len
  CHECK (bot_eta IS NULL OR char_length(bot_eta) <= 60);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_point text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_notified_at timestamptz;

COMMENT ON COLUMN wa_settings.bot_pickup_points IS 'Puntos para recoger: [{id,name,description,open}]. open = hoy está abierto.';
COMMENT ON COLUMN wa_settings.bot_eta IS 'Tiempo que el bot dice si le preguntan cuánto tarda el pedido (p. ej. 20 a 25 minutos).';
COMMENT ON COLUMN orders.pickup_point IS 'Nombre del punto donde el cliente recogerá el pedido.';
COMMENT ON COLUMN orders.pickup_notified_at IS 'Cuándo se le avisó al cliente dónde recoger.';

NOTIFY pgrst, 'reload schema';
