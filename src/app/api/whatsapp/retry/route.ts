import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Vuelve a poner en la cola un aviso que falló o se omitió (botón «Reintentar» del historial). */
export async function POST(request: NextRequest) {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })

    const body = await request.json().catch(() => ({}))
    const id = typeof body?.id === 'string' ? body.id : ''
    if (!id) return NextResponse.json({ ok: false, error: 'Falta el aviso' }, { status: 400 })

    const { data, error } = await createAdminClient()
        .from('wa_outbox')
        .update({
            status: 'pending', attempts: 0, last_error: null, locked_at: null,
            send_after: new Date().toISOString(),
            // Reintentar a mano reinicia la caducidad de 2 h.
            created_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('business_id', owner.businessId)
        .in('status', ['failed', 'skipped'])
        .select('id')

    if (error) return NextResponse.json({ ok: false, error: error.message })
    if (!data?.length) return NextResponse.json({ ok: false, error: 'Ese aviso ya no se puede reintentar.' })
    return NextResponse.json({ ok: true })
}
