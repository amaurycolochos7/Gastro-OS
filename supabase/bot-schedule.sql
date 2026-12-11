-- =============================================================================
-- Bot de WhatsApp: horario de atención
-- =============================================================================
-- Idempotente y aditiva (solo agrega una columna). Se corre contra el Postgres del Supabase self-hosted
-- ANTES de desplegar la app:
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/bot-schedule.sql
--
--   · wa_settings.bot_schedule: {"enabled": true, "open": "18:00", "close": "22:30", "days": [0,1,2,3,4,5,6]}
--     Hora de México; días 0 = domingo … 6 = sábado; si close <= open cierra al día siguiente.
--     NULL o enabled=false = sin horario (el bot atiende siempre, como antes).
--     Fuera de horario el bot avisa que no hay servicio y a qué hora abre (mensaje fijo, sin IA).
-- =============================================================================

ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_schedule jsonb;

ALTER TABLE wa_settings DROP CONSTRAINT IF EXISTS wa_settings_bot_schedule_shape;
ALTER TABLE wa_settings ADD CONSTRAINT wa_settings_bot_schedule_shape
  CHECK (bot_schedule IS NULL OR jsonb_typeof(bot_schedule) = 'object');

COMMENT ON COLUMN wa_settings.bot_schedule IS 'Horario de atención del bot: {enabled, open "HH:MM", close "HH:MM", days [0-6]}. Hora de México.';

NOTIFY pgrst, 'reload schema';
