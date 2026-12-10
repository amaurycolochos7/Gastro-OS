// Operaciones del punto de venta que funcionan con o sin internet.
// Cada operación lleva los ids generados en el dispositivo (orden, productos, pago), así subirla
// dos veces no duplica nada: si ya existe, se ignora. Se suben en el mismo orden en que se hicieron.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isTransientError, withTimeout } from './net'

export type ItemRow = {
    id: string
    order_id: string
    business_id: string
    product_id: string | null
    name_snapshot: string
    price_snapshot: number
    quantity: number
    notes: string | null
}

export type PaymentRow = {
    id: string
    order_id: string
    business_id: string
    cash_register_id: string
    amount: number
    method: 'cash' | 'card' | 'transfer'
    status: 'paid'
    paid_at: string
    created_by: string
}

export type OrderRow = {
    id: string
    business_id: string
    status: string
    service_type: 'dine_in' | 'takeaway' | 'delivery'
    table_number: string | null
    customer_name: string | null
    customer_phone: string | null
    delivery_address: string | null
    delivery_reference: string | null
    pay_with: number | null
    subtotal_snapshot: number
    discount_amount: number
    discount_reason: string | null
    total_snapshot: number
    created_by: string
    created_at: string
}

export type PosOp =
    | { kind: 'create'; order: OrderRow; localFolio: string; items: ItemRow[]; payment: PaymentRow | null }
    | { kind: 'add_items'; orderId: string; items: ItemRow[]; phone?: string | null; reopen: boolean }
    | { kind: 'pay'; orderId: string; payment: PaymentRow | null }
    | { kind: 'cancel'; orderId: string; reason: string }
    | { kind: 'close'; orderId: string }
    | { kind: 'dispatch'; orderId: string; at: string }
    | { kind: 'phone'; orderId: string; phone: string | null }
    | { kind: 'details'; orderId: string; patch: OrderDetailsPatch }

/** Datos de una cuenta abierta que se pueden corregir después de crearla (solo los que cambiaron). */
export type OrderDetailsPatch = Partial<Pick<OrderRow,
    'service_type' | 'table_number' | 'customer_name' | 'customer_phone' |
    'delivery_address' | 'delivery_reference' | 'pay_with'>>

export const opOrderId = (op: PosOp): string => (op.kind === 'create' ? op.order.id : op.orderId)

/** Cuenta abierta tal como la muestra el POS. */
export interface LocalOrderItem {
    id?: string
    name_snapshot: string
    quantity: number
    price_snapshot: number
    notes?: string | null
    product_id?: string | null
}

export interface LocalOrder {
    id: string
    folio: string
    table_number: string | null
    status: string
    total_snapshot: number | null
    subtotal_snapshot?: number | null
    discount_amount?: number | null
    discount_reason?: string | null
    created_at: string
    service_type: string | null
    customer_name?: string | null
    delivery_address?: string | null
    delivery_reference?: string | null
    pay_with?: number | null
    /** 'whatsapp' si la tomó el bot. */
    source?: string | null
    /** El cliente agregó productos por WhatsApp y el cajero aún no lo ha visto. */
    wa_changed?: boolean
    wa_changed_at?: string | null
    /** Punto donde el cliente recogerá (pedidos de WhatsApp para recoger) y cuándo se le avisó. */
    pickup_point?: string | null
    pickup_notified_at?: string | null
    customer_phone: string | null
    dispatched_at: string | null
    items: LocalOrderItem[]
    /** Pagado hasta ahora y los ids de esos pagos (para no contarlos dos veces). */
    paid: number
    paymentIds: string[]
    /** Tiene cambios hechos sin internet que aún no se suben. */
    pending?: boolean
}

const sumItems = (items: LocalOrderItem[]) => items.reduce((s, i) => s + Number(i.price_snapshot) * i.quantity, 0)
const round2 = (n: number) => Math.round(n * 100) / 100

const toLocalItem = (i: ItemRow): LocalOrderItem => ({
    id: i.id, name_snapshot: i.name_snapshot, quantity: i.quantity, price_snapshot: i.price_snapshot,
    notes: i.notes, product_id: i.product_id,
})

/** Aplica una operación a la lista de cuentas abiertas del dispositivo (sin internet o mientras se sube). */
export function applyOpLocal(orders: LocalOrder[], op: PosOp): LocalOrder[] {
    switch (op.kind) {
        case 'create': {
            if (orders.some((o) => o.id === op.order.id)) return orders
            const o = op.order
            const created: LocalOrder = {
                id: o.id, folio: op.localFolio, table_number: o.table_number, status: o.status,
                total_snapshot: o.total_snapshot, subtotal_snapshot: o.subtotal_snapshot,
                discount_amount: o.discount_amount, discount_reason: o.discount_reason,
                created_at: o.created_at, service_type: o.service_type, customer_name: o.customer_name,
                delivery_address: o.delivery_address, delivery_reference: o.delivery_reference, pay_with: o.pay_with,
                customer_phone: o.customer_phone, dispatched_at: null,
                items: op.items.map(toLocalItem),
                paid: op.payment ? op.payment.amount : 0,
                paymentIds: op.payment ? [op.payment.id] : [],
                pending: true,
            }
            return [created, ...orders]
        }
        case 'add_items':
            return orders.map((o) => {
                if (o.id !== op.orderId) return o
                const have = new Set(o.items.map((i) => i.id).filter(Boolean))
                const items = o.items.concat(op.items.filter((i) => !have.has(i.id)).map(toLocalItem))
                const total = round2(sumItems(items))
                return {
                    ...o, items, total_snapshot: total, subtotal_snapshot: total,
                    status: op.reopen && o.status === 'PAID' ? 'OPEN' : o.status,
                    customer_phone: op.phone !== undefined ? op.phone : o.customer_phone,
                    pending: true,
                }
            })
        case 'pay':
            return orders.map((o) => {
                if (o.id !== op.orderId) return o
                const p = op.payment
                const counted = !p || o.paymentIds.indexOf(p.id) >= 0
                return {
                    ...o, status: 'PAID', pending: true,
                    paid: counted ? o.paid : round2(o.paid + p!.amount),
                    paymentIds: counted ? o.paymentIds : o.paymentIds.concat(p!.id),
                }
            })
        case 'cancel':
        case 'close':
            return orders.filter((o) => o.id !== op.orderId)
        case 'dispatch':
            return orders.map((o) => (o.id === op.orderId ? { ...o, dispatched_at: o.dispatched_at || op.at, pending: true } : o))
        case 'phone':
            return orders.map((o) => (o.id === op.orderId ? { ...o, customer_phone: op.phone, pending: true } : o))
        case 'details':
            return orders.map((o) => (o.id === op.orderId ? { ...o, ...op.patch, pending: true } : o))
    }
    return orders
}

export class OpError extends Error {
    transient: boolean
    code?: string
    constructor(message: string, transient: boolean, code?: string) {
        super(message)
        this.transient = transient
        this.code = code
    }
}

type PgResult = { data?: unknown; error: { message?: string; code?: string } | null; status?: number }

async function q<T = unknown>(p: PromiseLike<PgResult>): Promise<T> {
    let r: PgResult
    try {
        r = await withTimeout(p, 15_000)
    } catch (e) {
        throw new OpError(String((e as Error)?.message || e), true)
    }
    if (r.error) throw new OpError(r.error.message || 'Error del servidor', isTransientError(r.error, r.status), r.error.code)
    return r.data as T
}

/** Sube una operación al servidor. Es idempotente: repetirla no duplica. Devuelve el folio real si creó la orden. */
export async function runOpRemote(supabase: SupabaseClient, op: PosOp, retry = false): Promise<{ folio?: string }> {
    switch (op.kind) {
        case 'create': {
            const o = op.order
            // Primer intento: directo (menos viajes). Solo si es un reintento se revisa si ya se había guardado.
            const existing = retry
                ? await q<{ folio: string } | null>(supabase.from('orders').select('folio').eq('id', o.id).maybeSingle())
                : null
            let folio = existing?.folio
            if (!folio) {
                folio = (await q<string | null>(supabase.rpc('get_next_folio', { p_business_id: o.business_id }))) || `GOS-${Date.now()}`
                try {
                    await q(supabase.from('orders').insert({ ...o, folio }))
                } catch (e) {
                    // Ya se había guardado (la respuesta anterior se perdió): seguir.
                    if ((e as OpError).code !== '23505') throw e
                    const again = await q<{ folio: string } | null>(supabase.from('orders').select('folio').eq('id', o.id).maybeSingle())
                    folio = again?.folio || folio
                }
            }
            // Productos y pago a la vez (los dos solo necesitan que la orden ya exista)
            await Promise.all([
                op.items.length ? q(supabase.from('order_items').upsert(op.items, { onConflict: 'id', ignoreDuplicates: true })) : null,
                op.payment ? q(supabase.from('payments').upsert(op.payment, { onConflict: 'id', ignoreDuplicates: true })) : null,
            ])
            return { folio }
        }
        case 'add_items': {
            if (op.items.length) await q(supabase.from('order_items').upsert(op.items, { onConflict: 'id', ignoreDuplicates: true }))
            const all = await q<{ price_snapshot: number; quantity: number }[]>(
                supabase.from('order_items').select('price_snapshot, quantity').eq('order_id', op.orderId))
            const total = round2((all || []).reduce((s, i) => s + Number(i.price_snapshot) * i.quantity, 0))
            const patch: Record<string, unknown> = { subtotal_snapshot: total, total_snapshot: total }
            if (op.phone !== undefined) patch.customer_phone = op.phone
            await q(supabase.from('orders').update(patch).eq('id', op.orderId))
            // Si la cuenta ya estaba Pagada (se le agregan productos después), vuelve a Abierta.
            if (op.reopen) await q(supabase.from('orders').update({ status: 'OPEN' }).eq('id', op.orderId).eq('status', 'PAID'))
            return {}
        }
        case 'pay':
            if (op.payment) await q(supabase.from('payments').upsert(op.payment, { onConflict: 'id', ignoreDuplicates: true }))
            await q(supabase.from('orders').update({ status: 'PAID' }).eq('id', op.orderId))
            return {}
        case 'cancel':
            await q(supabase.from('orders').update({ status: 'CANCELLED', cancel_reason: op.reason }).eq('id', op.orderId))
            return {}
        case 'close':
            await q(supabase.from('orders').update({ status: 'CLOSED' }).eq('id', op.orderId))
            return {}
        case 'dispatch':
            await q(supabase.from('orders').update({ dispatched_at: op.at }).eq('id', op.orderId).is('dispatched_at', null))
            return {}
        case 'phone':
            await q(supabase.from('orders').update({ customer_phone: op.phone }).eq('id', op.orderId))
            return {}
        case 'details':
            if (Object.keys(op.patch).length) await q(supabase.from('orders').update(op.patch).eq('id', op.orderId))
            return {}
    }
    return {}
}

/** Texto corto para la lista de cambios que no se pudieron subir. */
export function describeOp(op: PosOp): string {
    switch (op.kind) {
        case 'create': {
            const label = op.order.table_number || op.order.customer_name || op.localFolio
            return op.payment ? `Venta ${label} ($${op.payment.amount.toFixed(2)})` : `Orden ${label}`
        }
        case 'add_items': return `Productos agregados (${op.items.length})`
        case 'pay': return op.payment ? `Cobro de $${op.payment.amount.toFixed(2)}` : 'Cobro'
        case 'cancel': return 'Cancelación de orden'
        case 'close': return 'Orden finalizada'
        case 'dispatch': return 'Pedido en camino'
        case 'phone': return 'Teléfono de la orden'
        case 'details': return 'Datos del pedido'
    }
    return 'Cambio'
}
