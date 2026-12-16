// Empleado desactivado: la base ya le niega todo (supabase/hardening.sql); esto es para decírselo.
import type { SupabaseClient } from '@supabase/supabase-js'

export const DISABLED_MESSAGE = 'Tu usuario fue desactivado y no tienes acceso. Habla con el dueño del negocio.'
export const DISABLED_PATH = '/account/disabled'

/** true solo si el servidor lo confirma: sin red o con error no se saca a nadie. */
export async function isAccessDisabled(supabase: SupabaseClient): Promise<boolean> {
    const { data, error } = await supabase.rpc('my_access_status')
    return !error && data === 'disabled'
}
