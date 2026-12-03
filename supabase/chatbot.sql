-- =============================================================================
-- Bot conversacional de WhatsApp (atiende a los clientes que escriben "hola", preguntan por el menú, etc.)
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted ANTES de desplegar la app:
--   docker exec -i <contenedor-db> psql -U supabase_admin -d postgres < supabase/chatbot.sql
--   (haz antes un pg_dump de respaldo, ver docs/DESPLIEGUE-WHATSAPP-IMPRESION.md)
--
-- El bot NUNCA crea pedidos: solo conversa, recoge lo que el cliente quiere y le manda un resumen.
-- El cajero captura el pedido a mano en el punto de venta.
--
-- Qué guarda cada tabla:
--   · wa_settings (columnas bot_*): el interruptor y las reglas que el dueño configura en Ajustes → WhatsApp.
--   · wa_bot_chats: una fila por cliente (teléfono) con el estado de la conversación (pedido en curso,
--     historial corto). Se reinicia sola tras 6 h sin escribir. Solo el servidor la lee y escribe
--     (RLS activa SIN políticas: ni el navegador ni los demás negocios la ven).
--   · wa_bot_usage: llamadas a la IA por negocio y día (tope de gasto).
-- =============================================================================

-- ── 1. Ajustes del bot por negocio ──────────────────────────────────────────
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_delivery boolean NOT NULL DEFAULT true;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_pickup boolean NOT NULL DEFAULT true;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_ask_change boolean NOT NULL DEFAULT true;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_upsell boolean NOT NULL DEFAULT true;
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_notes text;
-- Lo que HOY no se ofrece por WhatsApp (el menú del POS no cambia): productos y categorías apagadas.
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_off_product_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE wa_settings ADD COLUMN IF NOT EXISTS bot_off_category_ids uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE wa_settings DROP CONSTRAINT IF EXISTS wa_settings_bot_notes_len;
ALTER TABLE wa_settings ADD CONSTRAINT wa_settings_bot_notes_len
  CHECK (bot_notes IS NULL OR char_length(bot_notes) <= 600);

COMMENT ON COLUMN wa_settings.bot_enabled IS 'Bot conversacional activo: contesta a quien escribe al WhatsApp del negocio.';
COMMENT ON COLUMN wa_settings.bot_off_product_ids IS 'Productos que hoy el bot NO ofrece (dice que no hay).';
COMMENT ON COLUMN wa_settings.bot_off_category_ids IS 'Categorías enteras que hoy el bot NO ofrece.';

-- ── 2. Conversaciones ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wa_bot_chats (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  phone text NOT NULL CHECK (phone ~ '^[0-9]{10,15}$'),
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  paused_until timestamptz,
  last_in_at timestamptz,
  last_out_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, phone)
);

ALTER TABLE wa_bot_chats ENABLE ROW LEVEL SECURITY;
-- Sin políticas a propósito: solo el servidor (service role) accede.
REVOKE ALL ON wa_bot_chats FROM anon, authenticated;
GRANT ALL ON wa_bot_chats TO service_role;

-- ── 3. Uso de la IA (tope diario) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS wa_bot_usage (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  day date NOT NULL,
  calls integer NOT NULL DEFAULT 0,
  tokens integer NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, day)
);

ALTER TABLE wa_bot_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON wa_bot_usage FROM anon, authenticated;
GRANT ALL ON wa_bot_usage TO service_role;

-- Suma una llamada de forma atómica y devuelve el total del día (para aplicar el tope).
CREATE OR REPLACE FUNCTION wa_bot_usage_add(p_business_id uuid, p_day date, p_tokens integer)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO wa_bot_usage (business_id, day, calls, tokens)
  VALUES (p_business_id, p_day, 1, GREATEST(p_tokens, 0))
  ON CONFLICT (business_id, day)
  DO UPDATE SET calls = wa_bot_usage.calls + 1, tokens = wa_bot_usage.tokens + GREATEST(p_tokens, 0)
  RETURNING calls;
$$;

REVOKE ALL ON FUNCTION wa_bot_usage_add(uuid, date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION wa_bot_usage_add(uuid, date, integer) TO service_role;

NOTIFY pgrst, 'reload schema';
