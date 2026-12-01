import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { currentAgent, getSettings, jsonError, publicAgent, requireMember } from '@/lib/print/server'
import { resolvePrintSettings } from '@/lib/print/ticket'

export const dynamic = 'force-dynamic'

/** Ajustes + estado del agente + resumen de la cola. */
export async function GET() {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    const db = createAdminClient()
    const [settings, agent, { data: open }] = await Promise.all([
        getSettings(member.businessId),
        currentAgent(member.businessId),
        db.from('print_jobs').select('status').eq('business_id', member.businessId).in('status', ['pending', 'printing', 'failed'])
            .gte('created_at', new Date(Date.now() - 48 * 3600e3).toISOString()),
    ])
    const queue = { pending: 0, printing: 0, failed: 0 }
    for (const j of open ?? []) queue[j.status as keyof typeof queue] += 1
    return NextResponse.json(
        { settings, agent: publicAgent(agent), queue, can_manage: member.isAdmin },
        { headers: { 'Cache-Control': 'no-store' } },
    )
}

/** Guarda los ajustes (dueño o admin). Recibe el objeto parcial; se valida y normaliza. */
export async function PUT(request: Request) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    if (!member.isAdmin) return jsonError('Solo el dueño o un administrador puede cambiar la impresión', 403)
    const patch = await request.json().catch(() => ({}))
    const current = await getSettings(member.businessId)
    const settings = resolvePrintSettings({ ...current, ...(patch && typeof patch === 'object' ? patch : {}), enabled: current.enabled })
    const { error } = await createAdminClient()
        .from('print_settings')
        .upsert({ business_id: member.businessId, settings, updated_at: new Date().toISOString() }, { onConflict: 'business_id' })
    if (error) return jsonError(error.message, 500)
    return NextResponse.json({ settings })
}
