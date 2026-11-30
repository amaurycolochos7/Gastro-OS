import { NextResponse } from 'next/server'
import { agentFromRequest } from '@/lib/print/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Latido + reclama el siguiente trabajo. El agente lo llama cada ~3 s.
 * Contrato (igual que MotoPartes): { job: null } | { job: { id, kind, copies, title, attempts, payload_b64 } }
 */
export async function GET(request: Request) {
    const r = await agentFromRequest(request)
    if ('error' in r) return r.error
    const { agent } = r
    const url = new URL(request.url)
    const version = (url.searchParams.get('version') || '').slice(0, 20)
    const printer = (url.searchParams.get('printer') || '').slice(0, 120)

    const db = createAdminClient()
    // Solo se pisan versión/impresora si el agente las manda.
    await db.from('print_agents').update({
        last_seen_at: new Date().toISOString(),
        ...(version && { agent_version: version }),
        ...(printer && { printer_name: printer }),
    }).eq('id', agent.id)

    const { data, error } = await db.rpc('print_job_claim', { p_business_id: agent.business_id, p_agent_id: agent.id })
    if (error) return NextResponse.json({ error: 'No se pudo leer la cola' }, { status: 500 })
    const job = (data as { id: string; kind: string; copies: number; title: string | null; attempts: number; payload_b64: string }[] | null)?.[0]
    if (!job) return NextResponse.json({ job: null })
    return NextResponse.json({
        job: { id: job.id, kind: job.kind, copies: job.copies, title: job.title, attempts: job.attempts, payload_b64: job.payload_b64 },
    })
}
