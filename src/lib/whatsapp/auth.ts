import { createClient } from '@/lib/supabase/server'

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
