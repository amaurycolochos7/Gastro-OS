import { createClient } from '@/lib/supabase/server'
import { getAuthUser } from '@/lib/supabase/auth-user'

/** Cualquier miembro activo (cajero incluido): para lo que necesita el POS (estado y comprobar números).
 *  Sesión verificada localmente con el JWKS (getAuthUser): el POS lo consulta seguido. */
export async function requireActiveMember(): Promise<{ userId: string; businessId: string; /** Sucursal fija del usuario (null = trabaja en todas). */ branchId: string | null } | null> {
    const supabase = await createClient()
    const user = await getAuthUser(supabase)
    if (!user) return null
    const { data: membership } = await supabase
        .from('business_memberships')
        .select('business_id, branch_id')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .limit(1)
        .maybeSingle()
    if (!membership) return null
    return { userId: user.id, businessId: membership.business_id, branchId: (membership.branch_id as string | null) ?? null }
}

/**
 * Para las rutas /api/whatsapp/*: el middleware deja pasar /api sin sesión, así que cada ruta
 * comprueba aquí que quien llama es el DUEÑO activo de su negocio. Devuelve su negocio o null.
 */
export async function requireOwner(): Promise<{ userId: string; businessId: string; businessName: string } | null> {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return null
    const { data: membership } = await supabase
        .from('business_memberships')
        .select('business_id, role, status, businesses(name)')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .single()
    if (!membership || membership.role !== 'OWNER') return null
    const business = membership.businesses as unknown as { name: string } | null
    return { userId: user.id, businessId: membership.business_id, businessName: business?.name || '' }
}
