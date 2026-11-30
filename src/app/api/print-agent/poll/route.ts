import { NextResponse } from 'next/server'
import { agentFromRequest, waitForPrintJob } from '@/lib/print/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type ClaimedJob = { id: string; kind: string; copies: number; title: string | null; attempts: number; payload_b64: string }

/**
 * Latido + reclama el siguiente trabajo.
 * Contrato (igual que MotoPartes): { job: null } | { job: { id, kind, copies, title, attempts, payload_b64 } }
 *
 * Long-polling: si no hay trabajo, la respuesta se RETIENE hasta HOLD_MS y se contesta en cuanto
 * se encola un ticket (aviso en memoria desde enqueue) → el ticket sale casi al instante en vez de
 * esperar a la siguiente consulta (cada ~3 s). El agente instalado corta a los 15 s, así que
 * HOLD_MS deja margen; no hace falta actualizar ni reinstalar el agente.
 * Mientras espera revisa la cola cada RECHECK_MS por si el trabajo llegó por otra vía.
 */
const HOLD_MS = 10_000
const RECHECK_MS = 2_500

export async function GET(request: Request) {
    const r = await agentFromRequest(request)
    if ('error' in r) return r.error
    const { agent } = r
    const url = new URL(request.url)
    const version = (url.searchParams.get('version') || '').slice(0, 20)
    const printer = (url.searchParams.get('printer') || '').slice(0, 120)

    const db = createAdminClient()
    const claim = async (): Promise<ClaimedJob | null | 'error'> => {
        const { data, error } = await db.rpc('print_job_claim', { p_business_id: agent.business_id, p_agent_id: agent.id })
        if (error) return 'error'
        return (data as ClaimedJob[] | null)?.[0] ?? null
    }

    // Latido y primer intento en paralelo. Solo se pisan versión/impresora si el agente las manda.
    const [, first] = await Promise.all([
        db.from('print_agents').update({
            last_seen_at: new Date().toISOString(),
            ...(version && { agent_version: version }),
            ...(printer && { printer_name: printer }),
        }).eq('id', agent.id),
        claim(),
    ])

    let job = first
    const deadline = Date.now() + HOLD_MS
    while (job === null && !request.signal.aborted) {
        const left = deadline - Date.now()
        if (left <= 0) break
        await waitForPrintJob(agent.business_id, Math.min(RECHECK_MS, left), request.signal)
        if (request.signal.aborted) break
        job = await claim()
    }

    if (job === 'error') return NextResponse.json({ error: 'No se pudo leer la cola' }, { status: 500 })
    if (!job) return NextResponse.json({ job: null })
    return NextResponse.json({
        job: { id: job.id, kind: job.kind, copies: job.copies, title: job.title, attempts: job.attempts, payload_b64: job.payload_b64 },
    })
}
