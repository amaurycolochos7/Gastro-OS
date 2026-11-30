-- =============================================================================
-- Impresión de tickets (copia del diseño de MotoPartes, docs/IMPRESION.md de allá)
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy
-- (Studio del stack o: docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/printing.sql)
--
-- Flujo:
--   POS / Órdenes "Imprimir" → API (Next.js) arma el ticket en ESC/POS y lo deja en print_jobs
--   → el agente de Windows (services/print-agent, GastroOS-Impresion.exe) pregunta cada 3 s con
--     su clave (x-print-key: gop_…) → recibe el ticket → lo manda a la impresora USB → confirma.
--
-- El navegador NO lee ni escribe estas tablas directo: todo pasa por /api/print/* y
-- /api/print-agent/* con la service role, que filtran por negocio a mano.
-- =============================================================================

CREATE TABLE IF NOT EXISTS print_agents (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text,
  key_hash text NOT NULL UNIQUE,          -- SHA-256 de la clave; la clave en claro solo se muestra una vez
  key_prefix text NOT NULL,               -- "gop_Ab12" para reconocerla en el panel
  printer_name text,
  agent_version text,
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_print_agents_business ON print_agents(business_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS print_jobs (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  order_id uuid REFERENCES orders(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('ticket', 'test')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'printing', 'printed', 'failed', 'cancelled')),
  copies integer NOT NULL DEFAULT 1 CHECK (copies BETWEEN 1 AND 3),
  attempts integer NOT NULL DEFAULT 0,
  error text,
  title text,
  payload_b64 text NOT NULL,              -- bytes ESC/POS en base64
  agent_id uuid REFERENCES print_agents(id) ON DELETE SET NULL,
  claimed_at timestamptz,
  next_attempt_at timestamptz,
  printed_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_print_jobs_queue ON print_jobs(business_id, created_at) WHERE status IN ('pending', 'printing');
CREATE INDEX IF NOT EXISTS idx_print_jobs_business ON print_jobs(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS print_settings (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz DEFAULT now()
);

-- RLS activado y SIN políticas: anon/authenticated no ven nada (la clave en hash incluida).
-- La service role se salta RLS. Así ningún cliente puede leer payloads de otro negocio.
ALTER TABLE print_agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE print_settings ENABLE ROW LEVEL SECURITY;

-- ── Reclamar el siguiente ticket (lo llama /api/print-agent/poll) ─────────────
-- Hace el mantenimiento de la cola del negocio y reclama UN trabajo de forma atómica
-- (FOR UPDATE SKIP LOCKED: dos sondeos simultáneos nunca se llevan el mismo ticket).
--   · "printing" sin respuesta en 60 s → vuelve a "pending" (o "failed" si ya van 5 intentos)
--   · "pending" de más de 48 h → "failed" (no imprimir tickets viejos al reconectar)
CREATE OR REPLACE FUNCTION print_job_claim(p_business_id uuid, p_agent_id uuid)
RETURNS SETOF print_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE print_jobs SET status = 'failed', error = 'La impresora no respondió'
  WHERE business_id = p_business_id AND status = 'printing'
    AND claimed_at < now() - interval '60 seconds' AND attempts >= 5;

  UPDATE print_jobs SET status = 'pending'
  WHERE business_id = p_business_id AND status = 'printing'
    AND claimed_at < now() - interval '60 seconds';

  UPDATE print_jobs SET status = 'failed', error = 'Expiró: la computadora estuvo desconectada más de 48 h'
  WHERE business_id = p_business_id AND status = 'pending'
    AND created_at < now() - interval '48 hours';

  RETURN QUERY
  UPDATE print_jobs j
  SET status = 'printing', claimed_at = now(), attempts = j.attempts + 1, agent_id = p_agent_id, error = NULL
  WHERE j.id = (
    SELECT id FROM print_jobs
    WHERE business_id = p_business_id AND status = 'pending'
      AND (next_attempt_at IS NULL OR next_attempt_at <= now())
    ORDER BY created_at
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION print_job_claim(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION print_job_claim(uuid, uuid) TO service_role;
