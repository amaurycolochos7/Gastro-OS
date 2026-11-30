import { NextResponse } from 'next/server'
import { QueueFullError, buildTicketDoc, currentAgent, enqueue, getSettings, jsonError, loadTicketInput, requireMember } from '@/lib/print/server'

export const dynamic = 'force-dynamic'

/**
 * Manda a imprimir el ticket de una orden. Si la computadora de la impresora está apagada, el
 * ticket queda en cola y sale cuando se conecte (agent_connected: false).
 * Body opcional: { copies?: 1..3, cash?: { received, change } } — el efectivo/cambio solo existe
 * en el momento del cobro, no se guarda en la base.
 */
export async function POST(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    const { orderId } = await params
    // Sin agente configurado no se encola nada: el POS imprime desde el navegador (como antes).
    if (!(await currentAgent(member.businessId))) {
        return NextResponse.json({ job: null, agent_configured: false, agent_connected: false })
    }
    const body = await request.json().catch(() => ({}))
    const settings = await getSettings(member.businessId)
    const input = await loadTicketInput(member, orderId, settings)
    if (!input) return jsonError('Orden no encontrada', 404)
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
        })
        return NextResponse.json(result, { status: 201 })
    } catch (e) {
        if (e instanceof QueueFullError) return jsonError(e.message, 429)
        return jsonError((e as Error).message, 500)
    }
}
