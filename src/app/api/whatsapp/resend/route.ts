import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { BotUnreachableError, botSendMessage, sessionKeyFor } from '@/lib/whatsapp/bot'
import { buildOrderMessage } from '@/lib/whatsapp/order-message'
import { toWhatsApp } from '@/lib/whatsapp/phone'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * "Reenviar resumen" del POS: manda AHORA el resumen con los productos ACTUALES del pedido
 * (p. ej. después de agregar cosas a la cuenta) y responde al momento si salió o por qué no.
 * Queda en el historial de WhatsApp (fila "summary" de wa_outbox actualizada).
 * Body: { orderId }
 */
export async function POST(request: Request) {
    const member = await requireActiveMember()
    if (!member) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const orderId = typeof body?.orderId === 'string' ? body.orderId : ''
    if (!orderId) return NextResponse.json({ ok: false, error: 'Falta el pedido' }, { status: 400 })

    const db = createAdminClient()
    const msg = await buildOrderMessage(db, member.businessId, orderId, 'summary', { manual: true })
    if (!msg.ok) return NextResponse.json({ ok: false, error: msg.message })
    if (!msg.phone) return NextResponse.json({ ok: false, error: 'El pedido no tiene teléfono del cliente.' })

    const record = (patch: Record<string, unknown>) => db.from('wa_outbox').upsert({
        business_id: member.businessId, order_id: orderId, kind: 'summary', phone: msg.phone,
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
