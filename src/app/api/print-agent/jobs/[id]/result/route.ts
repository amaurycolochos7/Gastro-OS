import { NextResponse } from 'next/server'
import { agentFromRequest, jsonError } from '@/lib/print/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

const MAX_ATTEMPTS = 5

/** El agente informa si el ticket salió: { ok: true } | { ok: false, error } */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
    const r = await agentFromRequest(request)
    if ('error' in r) return r.error
    const { id } = await params
    const body = await request.json().catch(() => ({}))
    const businessId = r.agent.business_id

    const db = createAdminClient()
    const { data: job } = await db
        .from('print_jobs')
        .select('id, status, attempts')
        .eq('id', id)
        .eq('business_id', businessId)
        .maybeSingle()
    if (!job) return jsonError('Trabajo no encontrado', 404)
    // Idempotente: si ya no está "imprimiendo" (cancelado, ya reportado) no se toca.
    if (job.status !== 'printing') return NextResponse.json({ ok: true })

    if (body?.ok === true) {
        await db.from('print_jobs')
            .update({ status: 'printed', printed_at: new Date().toISOString(), error: null })
            .eq('id', id).eq('business_id', businessId).eq('status', 'printing')
    } else {
        const msg = String(body?.error || 'Error de impresión').slice(0, 300)
        const giveUp = job.attempts >= MAX_ATTEMPTS
        await db.from('print_jobs')
            .update(giveUp
                ? { status: 'failed', error: msg }
                : { status: 'pending', error: msg, next_attempt_at: new Date(Date.now() + 15_000 * job.attempts).toISOString() })
            .eq('id', id).eq('business_id', businessId).eq('status', 'printing')
    }
    return NextResponse.json({ ok: true })
}
