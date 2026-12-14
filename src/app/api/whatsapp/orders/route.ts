import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { botSendMessage, sessionKeyFor } from '@/lib/whatsapp/bot'
import { toWhatsApp } from '@/lib/whatsapp/phone'
import { deliveryFields, type WaItem } from '@/lib/whatsapp/chatbot/orders'
import { acceptedMessage, rejectedMessage } from '@/lib/whatsapp/chatbot/render'
import { parsePickupPoints } from '@/lib/whatsapp/chatbot/types'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

type Req = {
    id: string
    business_id: string
    phone: string
    customer_name: string | null
    service_type: 'delivery' | 'pickup'
    address: string | null
    location_lat: number | null
    location_lng: number | null
    pay_with: number | null
    source?: string
    pickup_point?: string | null
    pickup_info?: string | null
    delivery_reference?: string | null
    items: WaItem[]
    total: number
    status: string
}

/** Avisa al cliente por el mismo chat. Si no sale, no pasa nada: el pedido ya quedó decidido. */
async function tell(businessId: string, phone: string, text: string) {
    try { await botSendMessage(sessionKeyFor(businessId), toWhatsApp(phone), text) } catch (e) {
        console.error('[wa-orders] no pude avisar al cliente:', (e as Error).message)
    }
}

/**
 * El cajero decide una solicitud de pedido que llegó por el bot de WhatsApp.
 *   accept → se crea la orden normal (queda abierta en la cola del POS) y se avisa al cliente.
 *   reject → se cierra la solicitud, se le avisa al cliente y su conversación queda libre para empezar de nuevo.
 * Body: { id, action: 'accept' | 'reject', reason?, pickupPoint? }  (pickupPoint = id del punto para recoger; si solo hay uno abierto se usa solo)
 */
export async function POST(request: Request) {
    const member = await requireActiveMember()
    if (!member) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })
    const body = await request.json().catch(() => ({}))
    const id = typeof body?.id === 'string' ? body.id : ''
    const action = body?.action === 'reject' ? 'reject' : body?.action === 'accept' ? 'accept' : ''
    if (!id || !action) return NextResponse.json({ ok: false, error: 'Faltan datos' }, { status: 400 })

    const db = createAdminClient()
    const now = new Date().toISOString()

    // «Reclamar» la solicitud: solo una persona puede decidirla (si dos cajeros tocan a la vez, gana uno).
    const { data: claimed } = await db.from('wa_orders')
        .update({ status: action === 'accept' ? 'accepted' : 'rejected', decided_by: member.userId, decided_at: now, updated_at: now,
            reject_reason: action === 'reject' ? String(body?.reason || '').trim().slice(0, 120) || null : null })
        .eq('id', id).eq('business_id', member.businessId).eq('status', 'pending')
        .select('*').maybeSingle()
    if (!claimed) return NextResponse.json({ ok: false, error: 'Esta solicitud ya fue atendida o no existe.' }, { status: 409 })
    const req = claimed as Req

    if (action === 'reject') {
        // Su conversación se libera: si escribe otra vez, empieza un pedido nuevo.
        await db.from('wa_bot_chats').delete().eq('business_id', member.businessId).eq('phone', req.phone)
        await tell(member.businessId, req.phone, rejectedMessage(String(body?.reason || '').trim().slice(0, 120)))
        return NextResponse.json({ ok: true })
    }

    // ── Aceptar: se crea la orden en la cola ──
    const undo = async (orderId?: string) => {
        if (orderId) await db.from('orders').delete().eq('id', orderId)
        await db.from('wa_orders').update({ status: 'pending', decided_by: null, decided_at: null, order_id: null }).eq('id', req.id)
    }
    try {
        const { data: folio, error: fe } = await db.rpc('get_next_folio', { p_business_id: member.businessId })
        if (fe || !folio) throw new Error(fe?.message || 'sin folio')
        // La orden queda en la sucursal que la aceptó (la fija del cajero, o la que trae el POS del dueño/administrador).
        let branchId: string | null = member.branchId
        if (!branchId && typeof body?.branchId === 'string') {
            const { data: br } = await db.from('branches').select('id').eq('id', body.branchId).eq('business_id', member.businessId).maybeSingle()
            branchId = (br?.id as string | undefined) ?? null
        }
        const { address, reference } = deliveryFields(req)
        const total = Math.round(Number(req.total) * 100) / 100
        const { data: order, error: oe } = await db.from('orders').insert({
            business_id: member.businessId,
            branch_id: branchId,
            folio,
            status: 'OPEN',
            service_type: req.service_type === 'delivery' ? 'delivery' : 'takeaway',
            customer_name: req.customer_name,
            customer_phone: req.phone,
            delivery_address: req.service_type === 'delivery' ? address : null,
            delivery_reference: req.service_type === 'delivery' ? reference : null,
            pay_with: req.pay_with,
            subtotal_snapshot: total,
            discount_amount: 0,
            total_snapshot: total,
            notes: req.source === 'web' ? 'Pedido desde la página del menú (WhatsApp)' : 'Pedido por WhatsApp',
            created_by: member.userId,
            source: 'whatsapp',
            wa_order_id: req.id,
        }).select('id, folio').single()
        if (oe || !order) throw new Error(oe?.message || 'no se creó la orden')

        const rows = (req.items || []).map(i => ({
            order_id: order.id, business_id: member.businessId, product_id: i.product_id,
            name_snapshot: i.name, price_snapshot: i.price, quantity: i.quantity, notes: i.notes || null,
        }))
        const { error: ie } = await db.from('order_items').insert(rows)
        if (ie) { await undo(order.id); throw new Error(ie.message) }

        await db.from('wa_orders').update({ order_id: order.id }).eq('id', req.id)

        // Pedido para recoger: si el cajero eligió punto (o solo hay uno abierto), se avisa junto con la aceptación.
        let point: { name: string; description: string } | null = null
        if (req.service_type === 'pickup' && req.pickup_point) {
            // Pedido de la página: el cliente ya eligió dónde recoger.
            point = { name: req.pickup_point, description: req.pickup_info || '' }
            await db.from('orders').update({ pickup_point: point.name, pickup_notified_at: new Date().toISOString() }).eq('id', order.id)
        } else if (req.service_type === 'pickup') {
            const { data: st } = await db.from('wa_settings').select('bot_pickup_points').eq('business_id', member.businessId).maybeSingle()
            const open = parsePickupPoints(st?.bot_pickup_points).filter(p => p.open)
            const wanted = typeof body?.pickupPoint === 'string' ? open.find(p => p.id === body.pickupPoint) : undefined
            point = wanted || (open.length === 1 ? open[0] : null)
            if (point) await db.from('orders').update({ pickup_point: point.name, pickup_notified_at: new Date().toISOString() }).eq('id', order.id)
        }
        await tell(member.businessId, req.phone, acceptedMessage(req.customer_name || '', point))
        return NextResponse.json({ ok: true, orderId: order.id, folio: order.folio })
    } catch (e) {
        console.error('[wa-orders] no pude aceptar:', (e as Error).message)
        await undo()
        return NextResponse.json({ ok: false, error: 'No se pudo crear la orden. Intenta de nuevo.' }, { status: 500 })
    }
}
