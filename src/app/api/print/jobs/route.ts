import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { JOB_COLUMNS, jsonError, publicJob, requireMember } from '@/lib/print/server'

export const dynamic = 'force-dynamic'

/** Historial de impresión del negocio. ?limit=30&order_id= */
export async function GET(request: Request) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    const url = new URL(request.url)
    const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit') || '30') || 30))
    let q = createAdminClient().from('print_jobs').select(JOB_COLUMNS)
        .eq('business_id', member.businessId).order('created_at', { ascending: false }).limit(limit)
    const orderId = url.searchParams.get('order_id')
    if (orderId) q = q.eq('order_id', orderId)
    const { data, error } = await q
    if (error) return jsonError(error.message, 500)
    return NextResponse.json({ jobs: (data ?? []).map(publicJob) }, { headers: { 'Cache-Control': 'no-store' } })
}
