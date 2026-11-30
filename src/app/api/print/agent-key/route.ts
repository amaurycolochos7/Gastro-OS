import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { jsonError, newAgentKey, publicAgent, requireMember, sha256 } from '@/lib/print/server'

export const dynamic = 'force-dynamic'

/** Genera una clave nueva para el agente. Se muestra UNA sola vez; revoca la anterior. */
export async function POST() {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    if (!member.isAdmin) return jsonError('Solo el dueño o un administrador puede generar la clave', 403)
    const db = createAdminClient()
    const key = newAgentKey()
    await db.from('print_agents').update({ revoked_at: new Date().toISOString() })
        .eq('business_id', member.businessId).is('revoked_at', null)
    const { data: agent, error } = await db
        .from('print_agents')
        .insert({ business_id: member.businessId, key_hash: sha256(key), key_prefix: key.slice(0, 8), created_by: member.userId })
        .select('id, business_id, name, key_prefix, printer_name, agent_version, last_seen_at, revoked_at')
        .single()
    if (error || !agent) return jsonError(error?.message || 'No se pudo crear la clave', 500)
    return NextResponse.json({ key, agent: publicAgent(agent) })
}

/** Desconecta el agente (revoca la clave vigente). */
export async function DELETE() {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    if (!member.isAdmin) return jsonError('Solo el dueño o un administrador puede revocar la clave', 403)
    await createAdminClient().from('print_agents').update({ revoked_at: new Date().toISOString() })
        .eq('business_id', member.businessId).is('revoked_at', null)
    return NextResponse.json({ ok: true })
}
