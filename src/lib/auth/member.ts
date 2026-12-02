import { createClient } from '@/lib/supabase/server'
import { getAuthUser } from '@/lib/supabase/auth-user'
import type { Role } from '@/lib/types'

export type SessionMember = { userId: string; businessId: string; role: Role }

/**
 * Miembro activo que hace la petición, con su ROL. Usa la misma regla que el layout del
 * dashboard (la primera membresía activa), así la API y la pantalla siempre hablan del mismo negocio.
 * El middleware deja pasar /api sin sesión: cada ruta tiene que comprobar quién llama.
 */
export async function getSessionMember(): Promise<SessionMember | null> {
    const supabase = await createClient()
    const user = await getAuthUser(supabase)
    if (!user) return null
    const { data } = await supabase
        .from('business_memberships')
        .select('business_id, role')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle()
    if (!data) return null
    return { userId: user.id, businessId: data.business_id, role: data.role as Role }
}
