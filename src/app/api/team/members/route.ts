import { NextResponse } from 'next/server'
import { getSessionMember } from '@/lib/auth/member'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Lista del equipo del negocio (solo el dueño).
 *
 * La política de RLS de business_memberships solo deja ver la fila propia, así que desde el
 * navegador el dueño NUNCA veía a sus empleados (se creaban bien pero la lista salía vacía).
 * Aquí se lee con el servidor, ya comprobado que quien llama es el dueño, y se agregan el nombre
 * y el correo/teléfono de cada cuenta.
 */
export async function GET() {
    const me = await getSessionMember()
    if (!me) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (me.role !== 'OWNER') return NextResponse.json({ error: 'Solo el dueño puede ver el equipo' }, { status: 403 })

    const db = createAdminClient()
    const { data: rows, error } = await db
        .from('business_memberships')
        .select('id, user_id, role, status, invited_email, created_at, last_active_at, branch_id')
        .eq('business_id', me.businessId)
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
    if (error) return NextResponse.json({ error: 'No se pudo cargar el equipo' }, { status: 500 })

    const members = await Promise.all((rows || []).map(async (m) => {
        const { data } = await db.auth.admin.getUserById(m.user_id)
        const u = data?.user
        const meta = (u?.user_metadata || {}) as { full_name?: string; phone?: string | null }
        // Las cuentas creadas solo con teléfono llevan un correo interno (@phone.local): no se muestra.
        const realEmail = u?.email && !u.email.endsWith('@phone.local') ? u.email : (m.invited_email || null)
        return {
            id: m.id as string,
            user_id: m.user_id as string,
            role: m.role as string,
            status: m.status as string,
            created_at: m.created_at as string,
            branch_id: (m.branch_id as string | null) ?? null,
            last_active_at: (m.last_active_at as string | null) ?? null,
            name: meta.full_name || null,
            email: realEmail,
            phone: meta.phone || u?.phone || null,
        }
    }))

    return NextResponse.json({ members }, { headers: { 'Cache-Control': 'no-store' } })
}
