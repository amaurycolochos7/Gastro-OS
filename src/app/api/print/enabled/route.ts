import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getSettings, jsonError, requireMember } from '@/lib/print/server'

export const dynamic = 'force-dynamic'

/** Quién puede prender/apagar la impresión: ventas (cajero), administrador y dueño. */
const CAN_TOGGLE = ['OWNER', 'ADMIN', 'CASHIER']

/**
 * Prende o apaga la impresión del negocio. Body: { enabled: boolean }.
 * Al apagar, los tickets que esperaban en la cola se cancelan (no salen después).
 * El programa de impresión sigue conectado: al prender, vuelve a imprimir al instante.
 */
export async function POST(request: Request) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    if (!CAN_TOGGLE.includes(member.role)) return jsonError('Tu rol no puede cambiar la impresión', 403)
    const body = await request.json().catch(() => ({}))
    if (typeof body?.enabled !== 'boolean') return jsonError('Falta "enabled"', 400)

    const db = createAdminClient()
    const current = await getSettings(member.businessId)
    const settings = { ...current, enabled: body.enabled }
    const { error } = await db
        .from('print_settings')
        .upsert({ business_id: member.businessId, settings, updated_at: new Date().toISOString() }, { onConflict: 'business_id' })
    if (error) return jsonError(error.message, 500)

    let cancelled = 0
    if (!body.enabled) {
        const { data } = await db.from('print_jobs')
            .update({ status: 'cancelled', error: 'Cancelado: impresión apagada' })
            .eq('business_id', member.businessId)
            .in('status', ['pending'])
            .select('id')
        cancelled = data?.length ?? 0
    }
    return NextResponse.json({ enabled: body.enabled, cancelled }, { headers: { 'Cache-Control': 'no-store' } })
}
