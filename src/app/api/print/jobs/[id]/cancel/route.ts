import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { JOB_COLUMNS, jsonError, publicJob, requireMember } from '@/lib/print/server'

export const dynamic = 'force-dynamic'

/** Cancela un ticket que todavía está en espera. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    const { id } = await params
    const { data } = await createAdminClient().from('print_jobs')
        .update({ status: 'cancelled' })
        .eq('id', id).eq('business_id', member.businessId).eq('status', 'pending')
        .select(JOB_COLUMNS)
    if (!data?.length) return jsonError('Solo se puede cancelar un ticket que aún está en espera.', 400)
    return NextResponse.json({ job: publicJob(data[0]) })
}
