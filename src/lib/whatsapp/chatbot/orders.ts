// Del chat al punto de venta. Solo servidor (cliente de servicio).
//   · create: el cliente confirmó su resumen → se guarda una SOLICITUD (wa_orders, 'pending'). El POS suena y el cajero decide.
//   · update: el cliente agregó productos después → si la solicitud sigue pendiente se actualiza; si ya la aceptaron se
//     suman a la orden de la cola y se marca (wa_changed) para que el POS la pinte de otro color.
// Los precios salen del menú de la base, nunca de lo que dijo la IA o el cliente.
import { itemNote, mapsLink } from './render'
import type { ChatState, Menu, OrderItem, Submit } from './types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente de Supabase
type Db = { from: (t: string) => any }

export type WaItem = { product_id: string; name: string; price: number; quantity: number; notes: string }

export type SubmitResult =
    | { ok: true; waOrderId: string; accepted: boolean }
    | { ok: false; reason: 'closed' | 'rejected' | 'missing' | 'error' | 'invalid' }

const round2 = (n: number) => Math.round(n * 100) / 100

export function toWaItems(items: OrderItem[], menu: Menu): WaItem[] {
    const out: WaItem[] = []
    for (const it of items) {
        const p = menu.byId.get(it.productId)
        if (!p || it.quantity < 1) continue
        out.push({ product_id: p.id, name: p.name, price: p.price, quantity: it.quantity, notes: itemNote(it) })
    }
    return out
}

/** Junta líneas iguales (mismo producto y nota). */
export function mergeWaItems(a: WaItem[], b: WaItem[]): WaItem[] {
    const map = new Map<string, WaItem>()
    for (const it of [...a, ...b]) {
        const k = `${it.product_id}|${it.notes}`
        const cur = map.get(k)
        map.set(k, cur ? { ...cur, quantity: cur.quantity + it.quantity } : { ...it })
    }
    return [...map.values()]
}

export const waTotal = (items: WaItem[]) => round2(items.reduce((s, i) => s + i.price * i.quantity, 0))

/** Dirección y referencia como van en la orden y en el ticket. */
export function deliveryFields(req: { address: string | null; location_lat: number | null; location_lng: number | null; delivery_reference?: string | null }): { address: string | null; reference: string | null } {
    const hasLoc = req.location_lat != null && req.location_lng != null
    const link = hasLoc ? `Ubicación del cliente: ${mapsLink(Number(req.location_lat), Number(req.location_lng))}` : null
    const ref = (req.delivery_reference || '').trim()
    return { address: req.address || (hasLoc ? 'Ubicación enviada por el cliente' : null), reference: [ref, link].filter(Boolean).join(' · ') || null }
}

export async function submitToPos(db: Db, args: {
    businessId: string
    phone: string
    state: ChatState
    submit: Submit
    menu: Menu
}): Promise<SubmitResult> {
    const { businessId, phone, state, submit, menu } = args
    const items = toWaItems(submit.items, menu)
    if (items.length === 0) return { ok: false, reason: 'invalid' }

    if (submit.kind === 'create') {
        if (state.serviceType !== 'delivery' && state.serviceType !== 'pickup') return { ok: false, reason: 'invalid' }
        const { data, error } = await db.from('wa_orders').insert({
            business_id: businessId,
            phone,
            customer_name: state.customerName || null,
            service_type: state.serviceType,
            address: state.address || null,
            delivery_reference: state.reference || null,
            location_lat: state.location ? state.location.lat : null,
            location_lng: state.location ? state.location.lng : null,
            pay_with: state.pay.kind === 'amount' ? state.pay.amount : null,
            items,
            total: waTotal(items),
            status: 'pending',
        }).select('id').single()
        if (error || !data) { console.error('[wa-bot] no pude guardar la solicitud:', error?.message); return { ok: false, reason: 'error' } }
        return { ok: true, waOrderId: data.id as string, accepted: false }
    }

    // ── update ──
    if (!state.waOrderId) return { ok: false, reason: 'missing' }
    const { data: req } = await db.from('wa_orders').select('id, status, items, order_id')
        .eq('id', state.waOrderId).eq('business_id', businessId).eq('phone', phone).maybeSingle()
    if (!req) return { ok: false, reason: 'missing' }
    if (req.status === 'rejected') return { ok: false, reason: 'rejected' }
    const merged = mergeWaItems((req.items || []) as WaItem[], items)
    const total = waTotal(merged)

    if (req.status === 'pending') {
        const { error } = await db.from('wa_orders').update({ items: merged, total, updated_at: new Date().toISOString() })
            .eq('id', req.id).eq('status', 'pending')
        if (error) return { ok: false, reason: 'error' }
        return { ok: true, waOrderId: req.id as string, accepted: false }
    }

    // Ya aceptada: se suma a la orden que está en la cola.
    if (!req.order_id) return { ok: false, reason: 'closed' }
    const { data: order } = await db.from('orders').select('id, status, discount_amount, deleted_at')
        .eq('id', req.order_id).eq('business_id', businessId).maybeSingle()
    if (!order || order.deleted_at || !['OPEN', 'IN_PREP', 'READY', 'PAID'].includes(order.status)) return { ok: false, reason: 'closed' }

    const rows = items.map(i => ({
        order_id: order.id, business_id: businessId, product_id: i.product_id,
        name_snapshot: i.name, price_snapshot: i.price, quantity: i.quantity, notes: i.notes || null,
    }))
    const ins = await db.from('order_items').insert(rows)
    if (ins.error) { console.error('[wa-bot] no pude agregar productos a la orden:', ins.error.message); return { ok: false, reason: 'error' } }

    const discount = Number(order.discount_amount) || 0
    const now = new Date().toISOString()
    const patch: Record<string, unknown> = {
        subtotal_snapshot: total, total_snapshot: Math.max(0, round2(total - discount)),
        wa_changed: true, wa_changed_at: now, updated_at: now,
    }
    if (order.status === 'PAID') patch.status = 'OPEN' // se le agregó algo: vuelve a estar abierta (como en el POS)
    const upd = await db.from('orders').update(patch).eq('id', order.id)
    if (upd.error) { console.error('[wa-bot] no pude actualizar la orden:', upd.error.message); return { ok: false, reason: 'error' } }
    await db.from('wa_orders').update({ items: merged, total, updated_at: now }).eq('id', req.id)
    return { ok: true, waOrderId: req.id as string, accepted: true }
}
