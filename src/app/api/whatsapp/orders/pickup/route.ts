import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { BotUnreachableError, botSendMessage, sessionKeyFor } from '@/lib/whatsapp/bot'
import { toWhatsApp } from '@/lib/whatsapp/phone'
import { pickupNotice } from '@/lib/whatsapp/chatbot/render'
import { parsePickupPoints } from '@/lib/whatsapp/chatbot/types'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * El cajero le dice al cliente en qué punto recoger su pedido (un toque en el POS).
 * Body: { orderId, pointId }. Manda el aviso por WhatsApp y deja anotado el punto en la orden.
 */
export async function POST(request: Request) {
    const member = await requireActiveMember()
    if (!member) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const orderId = typeof body?.orderId === 'string' ? body.orderId : ''
    const pointId = typeof body?.pointId === 'string' ? body.pointId : ''
    if (!orderId || !pointId) return NextResponse.json({ ok: false, error: 'Faltan datos' }, { status: 400 })

    const db = createAdminClient()
    const [{ data: order }, { data: settings }] = await Promise.all([
        db.from('orders').select('id, status, customer_phone, deleted_at').eq('id', orderId).eq('business_id', member.businessId).maybeSingle(),
        db.from('wa_settings').select('bot_pickup_points').eq('business_id', member.businessId).maybeSingle(),
    ])
    if (!order || order.deleted_at) return NextResponse.json({ ok: false, error: 'La orden ya no existe.' })
    if (order.status === 'CANCELLED') return NextResponse.json({ ok: false, error: 'La orden se canceló.' })
    if (!order.customer_phone) return NextResponse.json({ ok: false, error: 'El pedido no tiene teléfono del cliente.' })
    const point = parsePickupPoints(settings?.bot_pickup_points).find(p => p.id === pointId)
    if (!point) return NextResponse.json({ ok: false, error: 'Ese punto ya no existe en Ajustes.' })

    try {
        await botSendMessage(sessionKeyFor(member.businessId), toWhatsApp(order.customer_phone), pickupNotice(point))
    } catch (e) {
        const raw = (e as Error).message || ''
        const error = e instanceof BotUnreachableError
            ? 'WhatsApp está desconectado. Reconéctalo en el menú WhatsApp.'
            : /not registered/i.test(raw) ? 'Ese número no tiene WhatsApp. Revisa el teléfono del pedido.'
                : 'No se pudo enviar. Intenta de nuevo.'
        return NextResponse.json({ ok: false, error })
    }
    await db.from('orders').update({ pickup_point: point.name, pickup_notified_at: new Date().toISOString() }).eq('id', orderId)
    return NextResponse.json({ ok: true, point: point.name })
}
