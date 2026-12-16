import { NextResponse } from 'next/server'
import { getSessionMember } from '@/lib/auth/member'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Nombres del equipo (dueño y administrador) para mostrar quién hizo cada cosa en la auditoría. */
export async function GET() {
    const me = await getSessionMember()
    if (!me) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (me.role !== 'OWNER' && me.role !== 'ADMIN') return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })

    const db = createAdminClient()
    const { data: rows, error } = await db.from('business_memberships').select('user_id').eq('business_id', me.businessId)
    if (error) return NextResponse.json({ error: 'No se pudo cargar el equipo' }, { status: 500 })

    const names: Record<string, string> = {}
    await Promise.all((rows || []).map(async ({ user_id }) => {
        const { data } = await db.auth.admin.getUserById(user_id)
        const u = data?.user
        const full = (u?.user_metadata as { full_name?: string } | undefined)?.full_name
        const email = u?.email && !u.email.endsWith('@phone.local') ? u.email.split('@')[0] : ''
        if (full || email) names[user_id] = full || email
    }))

    return NextResponse.json({ names }, { headers: { 'Cache-Control': 'no-store' } })
}
