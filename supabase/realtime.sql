-- =============================================================================
-- Realtime: publicar las tablas que escuchan el POS y la Cocina
-- =============================================================================
-- Idempotente. Se corre contra el Postgres del Supabase self-hosted en Dokploy
-- (Studio del stack o: docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/realtime.sql)
--
-- El contenedor `realtime` (infra/supabase/docker-compose.yml) solo manda cambios de las tablas que
-- estén en la publicación `supabase_realtime`. Sin esto, el websocket conecta pero nunca llega nada.
-- Los clientes siguen viendo SOLO las filas que su RLS les permite.
-- =============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  -- orders: POS y Cocina (INSERT/UPDATE) · payments: POS (INSERT)
  FOREACH t IN ARRAY ARRAY['orders', 'payments'] LOOP
    IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t)
       AND NOT EXISTS (
         SELECT 1 FROM pg_publication_tables
         WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
       ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
    END IF;
  END LOOP;
END $$;

-- Verificación: debe listar orders y payments
SELECT schemaname, tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' ORDER BY tablename;
