import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { BotUnreachableError, botSendMessage, sessionKeyFor } from '@/lib/whatsapp/bot'
import { buildOrderMessage } from '@/lib/whatsapp/order-message'
import { renderAskChange, renderReadyDelivery } from '@/lib/whatsapp/templates'
import { toWhatsApp } from '@/lib/whatsapp/phone'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Botón de WhatsApp de una cuenta abierta del POS. Manda AHORA y responde si salió o por qué no.
 *  - kind "summary" (por defecto): el resumen con los productos ACTUALES (queda en el historial,
 *    fila "summary" de wa_outbox).
 *  - kind "ask_change": pregunta con cuánto va a pagar (pedido a domicilio) para llevar cambio.
 *  - kind "ready": pedido PARA LLEVAR listo para recoger (usa el texto «Pedido listo» de Ajustes;
 *    queda como la fila "ready" de wa_outbox, así cocina no lo manda otra vez).
 *  - kind "ready_delivery": pedido A DOMICILIO ya preparado; se avisa que sale pronto.
 * Body: { orderId, kind? }
 */
export async function POST(request: Request) {
    const member = await requireActiveMember()
    if (!member) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const orderId = typeof body?.orderId === 'string' ? body.orderId : ''
    if (!orderId) return NextResponse.json({ ok: false, error: 'Falta el pedido' }, { status: 400 })

    const kind: 'summary' | 'ask_change' | 'ready' | 'ready_delivery' =
        body?.kind === 'ask_change' || body?.kind === 'ready' || body?.kind === 'ready_delivery' ? body.kind : 'summary'
    const db = createAdminClient()

    if (kind === 'ask_change' || kind === 'ready_delivery') {
        const [{ data: order }, { data: settings }] = await Promise.all([
            db.from('orders').select('folio, status, customer_name, customer_phone, total_snapshot, businesses(name)')
                .eq('id', orderId).eq('business_id', member.businessId).maybeSingle(),
            db.from('wa_settings').select('enabled').eq('business_id', member.businessId).maybeSingle(),
        ])
        if (!order) return NextResponse.json({ ok: false, error: 'La orden ya no existe.' })
        if (order.status === 'CANCELLED') return NextResponse.json({ ok: false, error: 'La orden se canceló.' })
        if (!settings?.enabled) return NextResponse.json({ ok: false, error: 'WhatsApp apagado en Ajustes.' })
        if (!order.customer_phone) return NextResponse.json({ ok: false, error: 'El pedido no tiene teléfono del cliente.' })
        const businessName = (order.businesses as unknown as { name: string } | null)?.name || ''
        const text = kind === 'ready_delivery'
            ? renderReadyDelivery({ customerName: order.customer_name, businessName, folio: order.folio })
            : renderAskChange({ customerName: order.customer_name, businessName, folio: order.folio, total: Number(order.total_snapshot) || 0 })
        try {
            await botSendMessage(sessionKeyFor(member.businessId), toWhatsApp(order.customer_phone), text)
            return NextResponse.json({ ok: true })
        } catch (e) {
            const raw = (e as Error).message || ''
            const error = e instanceof BotUnreachableError
                ? 'WhatsApp está desconectado. Reconéctalo en el menú WhatsApp.'
                : /not registered/i.test(raw) ? 'Ese número no tiene WhatsApp. Revisa el teléfono del pedido.'
                    : 'No se pudo enviar. Intenta de nuevo.'
            return NextResponse.json({ ok: false, error })
        }
    }

    // "summary" o "ready" (listo para recoger)
    const outboxKind = kind === 'ready' ? 'ready' : 'summary'
    const msg = await buildOrderMessage(db, member.businessId, orderId, outboxKind, { manual: true })
    if (!msg.ok) return NextResponse.json({ ok: false, error: msg.message })
    if (!msg.phone) return NextResponse.json({ ok: false, error: 'El pedido no tiene teléfono del cliente.' })

    const record = (patch: Record<string, unknown>) => db.from('wa_outbox').upsert({
        business_id: member.businessId, order_id: orderId, kind: outboxKind, phone: msg.phone,
        body: msg.body, attempts: 1, locked_at: null, created_at: new Date().toISOString(), ...patch,
    }, { onConflict: 'order_id,kind' })

    try {
        await botSendMessage(sessionKeyFor(member.businessId), toWhatsApp(msg.phone), msg.body)
        await record({ status: 'sent', sent_at: new Date().toISOString(), last_error: null })
        return NextResponse.json({ ok: true })
    } catch (e) {
        const raw = (e as Error).message || ''
        const error = e instanceof BotUnreachableError
            ? 'WhatsApp está desconectado. Reconéctalo en el menú WhatsApp.'
            : /not registered/i.test(raw) ? 'Ese número no tiene WhatsApp. Revisa el teléfono del pedido.'
                : 'No se pudo enviar. Intenta de nuevo.'
        await record({ status: 'failed', last_error: error })
        return NextResponse.json({ ok: false, error })
    }
}
