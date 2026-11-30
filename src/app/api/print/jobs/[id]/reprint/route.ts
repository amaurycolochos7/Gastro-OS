import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { JOB_COLUMNS, jsonError, notifyPrintJob, publicJob, requireMember } from '@/lib/print/server'

export const dynamic = 'force-dynamic'

/** Copia nueva de un ticket ya enviado (mismo contenido). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    const { id } = await params
    const db = createAdminClient()
    const { data: src } = await db.from('print_jobs')
        .select('order_id, kind, copies, title, payload_b64')
        .eq('id', id).eq('business_id', member.businessId).maybeSingle()
    if (!src) return jsonError('Trabajo no encontrado', 404)
    const { data: job, error } = await db.from('print_jobs')
        .insert({ ...src, business_id: member.businessId, status: 'pending', created_by: member.userId })
        .select(JOB_COLUMNS).single()
    if (error || !job) return jsonError(error?.message || 'No se pudo reimprimir', 500)
    notifyPrintJob(member.businessId) // el agente en espera lo toma al instante
    return NextResponse.json({ job: publicJob(job) }, { status: 201 })
}
