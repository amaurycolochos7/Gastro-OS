import { NextResponse } from 'next/server'
import { agentFromRequest } from '@/lib/print/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** El asistente de instalación comprueba que la clave sirva (no reclama trabajos). */
export async function GET(request: Request) {
    const r = await agentFromRequest(request)
    if ('error' in r) return r.error
    await createAdminClient().from('print_agents').update({ last_seen_at: new Date().toISOString() }).eq('id', r.agent.id)
    return NextResponse.json({ ok: true })
}
