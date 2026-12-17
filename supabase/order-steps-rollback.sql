-- Reversa de supabase/order-steps.sql
DROP FUNCTION IF EXISTS public.pos_reopen_order(uuid);
NOTIFY pgrst, 'reload schema';
