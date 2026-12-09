-- Inicio de sesión con teléfono.
-- Busca la cuenta dueña de un teléfono de 10 dígitos (columna auth.users.phone o el teléfono guardado en
-- su perfil), sin importar si se guardó con lada ("52…"). Devuelve su id solo si hay UNA cuenta
-- activa con ese número; si hay 0 o varias, devuelve NULL.
-- Solo la usa el servidor (service_role): nunca queda expuesta al navegador.
--   docker exec -i <contenedor-db> psql -U postgres -d postgres < supabase/phone-login.sql

CREATE OR REPLACE FUNCTION public.user_id_for_phone(p_phone text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_phone text := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
  v_ids uuid[];
BEGIN
  IF length(v_phone) <> 10 THEN
    RETURN NULL;
  END IF;

  SELECT array_agg(u.id) INTO v_ids
    FROM auth.users u
   WHERE u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until < now())
     AND (
           right(regexp_replace(COALESCE(u.phone, ''), '\D', '', 'g'), 10) = v_phone
        OR right(regexp_replace(COALESCE(u.raw_user_meta_data->>'phone', ''), '\D', '', 'g'), 10) = v_phone
     );

  IF v_ids IS NULL OR array_length(v_ids, 1) <> 1 THEN
    RETURN NULL;
  END IF;
  RETURN v_ids[1];
END;
$$;

REVOKE ALL ON FUNCTION public.user_id_for_phone(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.user_id_for_phone(text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.user_id_for_phone(text) TO service_role;
