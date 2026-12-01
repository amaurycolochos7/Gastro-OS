import { NextResponse } from 'next/server'
import { QueueFullError, buildTicketDoc, currentAgent, enqueue, getSettings, jsonError, loadTicketData, pendingJobsCount, requireMember } from '@/lib/print/server'

export const dynamic = 'force-dynamic'

/**
 * Manda a imprimir el ticket de una orden. Si la computadora de la impresora está apagada, el
 * ticket queda en cola y sale cuando se conecte (agent_connected: false).
 * Body opcional: { copies?: 1..3, cash?: { received, change } } — el efectivo/cambio solo existe
 * en el momento del cobro, no se guarda en la base.
 *
 * Rapidez: sesión verificada localmente y agente + ajustes + orden + cola en UNA tanda paralela
 * (antes eran ~9 consultas en cadena); al encolar se despierta al agente que está esperando.
 */
export async function POST(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    const { orderId } = await params
    const body = await request.json().catch(() => ({}))

    const [agent, settings, data, pendingCount] = await Promise.all([
        currentAgent(member.businessId),
        getSettings(member.businessId),
        loadTicketData(member, orderId),
        pendingJobsCount(member.businessId),
    ])

    if (!settings.enabled) return jsonError('La impresión está apagada. Actívala en el punto de venta (Imprimir: Sí).', 409)
    // Sin agente configurado no se encola nada: el POS imprime desde el navegador (como antes).
    if (!agent) {
        return NextResponse.json({ job: null, agent_configured: false, agent_connected: false })
    }
    if (!data) return jsonError('Orden no encontrada', 404)
    const input = { ...data, settings }

    const received = Number(body?.cash?.received)
    if (Number.isFinite(received) && received > 0) {
        const change = Number(body?.cash?.change)
        input.cash = { received, change: Number.isFinite(change) ? change : null }
    }
    try {
        const result = await enqueue({
            member, kind: 'ticket', doc: buildTicketDoc(input), settings, orderId,
            title: `${input.order.folio}${input.order.customer_name ? ` · ${input.order.customer_name}` : input.order.table_number ? ` · ${input.order.table_number}` : ''}`,
            copies: body?.copies,
            agent, pendingCount,
        })
        return NextResponse.json(result, { status: 201 })
    } catch (e) {
        if (e instanceof QueueFullError) return jsonError(e.message, 429)
        return jsonError((e as Error).message, 500)
    }
}
