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
    /** Efectivo entregado por el cliente (null: otro método o dato no disponible). */
    cash_received?: number | null
    /** Referencia de terminal o banco, si el negocio la usa. */
    reference?: string | null
}

export type OrderRow = {
    id: string
    business_id: string
    /** Sucursal donde se hizo (las operaciones guardadas antes de las sucursales no lo traen: la base usa la del usuario). */
    branch_id?: string | null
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
    /** Número corto para llamar al cliente (lo pone el dispositivo; si falta, la base). */
    call_number?: number | null
    /** La preparación se sigue aparte del cobro. */
    tracks_prep?: boolean
    /** Lugar en la fila de pendientes. */
    queue_at?: string | null
    discount_percent?: number | null
}

/** Turno de caja abierto sin internet (el id lo genera el dispositivo, así subirlo dos veces no duplica). */
export type RegisterRow = {
    id: string
    business_id: string
    branch_id?: string | null
    opened_by: string
    opened_at: string
    opening_amount: number
    status: 'open'
}

export type CashMoveRow = {
    id: string
    cash_register_id: string
    business_id: string
    type: 'in' | 'out'
    amount: number
    reason: string
    created_by: string
    created_at: string
}

export type CloseRegisterInput = {
    registerId: string
    countedCash: number
    keepFloat: number
    payroll: number
    notes: string | null
    /** Hora (del dispositivo) en que se hizo el corte. */
    at: string
}

export type PosOp =
    | { kind: 'open_register'; register: RegisterRow }
    | { kind: 'cash_move'; move: CashMoveRow }
    | { kind: 'report'; registerId: string; countedCash: number; payroll: number; keepFloat: number; notes: string }
    | { kind: 'close_register'; close: CloseRegisterInput }
    | { kind: 'create'; order: OrderRow; localFolio: string; items: ItemRow[]; payment: PaymentRow | null }
    | { kind: 'add_items'; orderId: string; items: ItemRow[]; phone?: string | null; reopen: boolean }
    | { kind: 'pay'; orderId: string; payment: PaymentRow | null; tracks?: boolean }
    | { kind: 'cancel'; orderId: string; reason: string }
    | { kind: 'close'; orderId: string }
    | { kind: 'dispatch'; orderId: string; at: string }
    | { kind: 'phone'; orderId: string; phone: string | null }
    | { kind: 'details'; orderId: string; patch: OrderDetailsPatch; base?: OrderDetailsPatch }
    | { kind: 'status'; orderId: string; from: string[]; to: 'OPEN' | 'IN_PREP' | 'READY' | 'DELIVERED'; at: string; dispatch?: boolean }
    | { kind: 'edit'; orderId: string; edit: OrderEdit; at: string }
    | { kind: 'queue_swap'; orderId: string; at: string; otherId: string; otherAt: string }

export type RefundRow = { id: string; method: 'cash' | 'card' | 'transfer'; amount: number; cash_register_id: string }

/** Cambio a un pedido ya guardado: lo aplica `pos_edit_order` en una sola transacción (repetirlo no duplica). */
export type OrderEdit = {
    id: string
    order_id: string
    /** Renglones y cantidades que veía quien hizo el cambio: si ya son otros, no se pisa. */
    base: Record<string, number>
    add: ItemRow[]
    remove: { item_id: string; quantity: number }[]
    notes: { item_id: string; notes: string }[]
    refunds: RefundRow[]
    reason: string | null
    cancel?: boolean
    keep_money?: boolean
}

/** Lo que cambió en un pedido (lo muestra la comanda). */
export interface LocalEdit {
    id: string
    added: { name: string; quantity: number; notes?: string | null; id?: string }[]
    removed: { name: string; quantity: number; notes?: string | null; id?: string }[]
    created_at: string
}

/** Datos de una cuenta abierta que se pueden corregir después de crearla (solo los que cambiaron). */
export type OrderDetailsPatch = Partial<Pick<OrderRow,
    'service_type' | 'table_number' | 'customer_name' | 'customer_phone' |
    'delivery_address' | 'delivery_reference' | 'pay_with'>>

/** Clave de agrupación: la orden, o el turno de caja (`cash:<id>`) para las operaciones de caja. */
export const opOrderId = (op: PosOp): string => {
    switch (op.kind) {
        case 'create': return op.order.id
        case 'open_register': return `cash:${op.register.id}`
        case 'cash_move': return `cash:${op.move.cash_register_id}`
        case 'report': return `cash:${op.registerId}`
        case 'close_register': return `cash:${op.close.registerId}`
        default: return op.orderId
    }
}

/** ¿Es una operación de caja (turno, movimiento, reporte o corte)? */
export const isCashOp = (op: PosOp): boolean =>
    op.kind === 'open_register' || op.kind === 'cash_move' || op.kind === 'report' || op.kind === 'close_register'

/** Cuenta abierta tal como la muestra el POS. */
export interface LocalOrderItem {
    id?: string
    name_snapshot: string
    quantity: number
    price_snapshot: number
    notes?: string | null
    product_id?: string | null
    created_at?: string | null
}

export interface LocalPayment {
    id: string
    amount: number
    method: 'cash' | 'card' | 'transfer'
    paid_at: string | null
    cash_received?: number | null
    reference?: string | null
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
    /** Última modificación en el servidor (para releer solo lo que cambió). */
    updated_at?: string | null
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
    payments?: LocalPayment[]
    call_number?: number | null
    tracks_prep?: boolean
    queue_at?: string | null
    prep_started_at?: string | null
    ready_at?: string | null
    /** Descuento en porcentaje (se recalcula al cambiar el pedido). */
    discount_percent?: number | null
    /** Cambios hechos al pedido (para la comanda). */
    edits?: LocalEdit[]
    /** Tiene cambios hechos sin internet que aún no se suben. */
    pending?: boolean
}

const sumItems = (items: LocalOrderItem[]) => items.reduce((s, i) => s + Number(i.price_snapshot) * i.quantity, 0)
const round2 = (n: number) => Math.round(n * 100) / 100

type Totals = Pick<LocalOrder, 'items' | 'discount_amount'>
/** Total de la cuenta: productos menos el descuento (la base lo calcula igual). */
export const orderTotalOf = (o: Totals) => round2(Math.max(0, sumItems(o.items) - Number(o.discount_amount || 0)))
/** Pago y preparación son cosas distintas: esto solo dice si ya no debe nada. */
export const isPaidOrder = (o: Totals & Pick<LocalOrder, 'paid'>) => o.paid > 0 && o.paid >= orderTotalOf(o) - 0.005

/** Total y descuento después de cambiar renglones (la misma regla que la base). */
export function retotal(o: Pick<LocalOrder, 'discount_amount' | 'discount_percent'>, items: LocalOrderItem[]) {
    const subtotal = round2(sumItems(items))
    const discount = o.discount_percent ? round2(subtotal * Number(o.discount_percent) / 100) : Math.min(Number(o.discount_amount || 0), subtotal)
    return { subtotal, discount, total: round2(Math.max(0, subtotal - discount)) }
}

const toLocalItem = (i: ItemRow): LocalOrderItem => ({
    id: i.id, name_snapshot: i.name_snapshot, quantity: i.quantity, price_snapshot: i.price_snapshot,
    notes: i.notes, product_id: i.product_id, created_at: new Date().toISOString(),
})

const toLocalPayment = (p: PaymentRow): LocalPayment => ({
    id: p.id, amount: p.amount, method: p.method, paid_at: p.paid_at, cash_received: p.cash_received, reference: p.reference,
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
                payments: op.payment ? [toLocalPayment(op.payment)] : [],
                discount_percent: o.discount_percent,
                call_number: o.call_number, tracks_prep: o.tracks_prep, queue_at: o.queue_at ?? o.created_at,
                pending: true,
            }
            return [created, ...orders]
        }
        case 'add_items':
            return orders.map((o) => {
                if (o.id !== op.orderId) return o
                const have = new Set(o.items.map((i) => i.id).filter(Boolean))
                const items = o.items.concat(op.items.filter((i) => !have.has(i.id)).map(toLocalItem))
                return {
                    ...o, items, total_snapshot: orderTotalOf({ ...o, items }), subtotal_snapshot: round2(sumItems(items)),
                    status: (op.reopen && o.status === 'PAID') || (o.tracks_prep && (o.status === 'READY' || o.status === 'DELIVERED')) ? 'OPEN' : o.status,
                    customer_phone: op.phone !== undefined ? op.phone : o.customer_phone,
                    pending: true,
                }
            })
        case 'edit': {
            const e = op.edit
            if (e.cancel) return orders.filter((o) => o.id !== op.orderId)
            return orders.map((o) => {
                if (o.id !== op.orderId || (o.edits || []).some((x) => x.id === e.id)) return o
                const taken: Record<string, number> = {}
                for (const r of e.remove) taken[r.item_id] = (taken[r.item_id] || 0) + r.quantity
                const removed = o.items.filter((i) => i.id && taken[i.id]).map((i) => ({ id: i.id, name: i.name_snapshot, quantity: taken[i.id!], notes: i.notes }))
                const notes: Record<string, string> = {}
                for (const n of e.notes) notes[n.item_id] = n.notes
                const have = new Set(o.items.map((i) => i.id).filter(Boolean))
                const items = o.items
                    .map((i) => (i.id ? { ...i, quantity: i.quantity - (taken[i.id] || 0), notes: i.id in notes ? notes[i.id] || null : i.notes } : i))
                    .filter((i) => i.quantity > 0)
                    .concat(e.add.filter((i) => !have.has(i.id)).map(toLocalItem))
                const t = retotal(o, items)
                const refunds = e.refunds.filter((r) => o.paymentIds.indexOf(r.id) < 0)
                const paid = round2(o.paid - refunds.reduce((s, r) => s + r.amount, 0))
                const reopen = e.add.length > 0 && !!o.tracks_prep && (o.status === 'READY' || o.status === 'DELIVERED' || o.status === 'PAID' || o.status === 'CLOSED')
                return {
                    ...o, items, pending: true,
                    subtotal_snapshot: t.subtotal, discount_amount: t.discount, total_snapshot: t.total,
                    paid,
                    paymentIds: o.paymentIds.concat(refunds.map((r) => r.id)),
                    payments: (o.payments || []).concat(refunds.map((r) => ({ id: r.id, amount: -r.amount, method: r.method, paid_at: op.at }))),
                    status: reopen ? 'OPEN' : o.status === 'CLOSED' && paid < t.total - 0.005 ? 'DELIVERED' : o.status === 'PAID' && paid < t.total - 0.005 ? 'OPEN' : o.status,
                    edits: (o.edits || []).concat({ id: e.id, added: e.add.map((i) => ({ id: i.id, name: i.name_snapshot, quantity: i.quantity, notes: i.notes })), removed, created_at: op.at }),
                }
            })
        }
        case 'pay':
            return orders.map((o) => {
                if (o.id !== op.orderId) return o
                const p = op.payment
                const counted = !p || o.paymentIds.indexOf(p.id) >= 0
                return {
                    // El estado lo decide el servidor (con cocina, cobrar no mueve la comanda).
                    ...o, pending: true,
                    paid: counted ? o.paid : round2(o.paid + p!.amount),
                    paymentIds: counted ? o.paymentIds : o.paymentIds.concat(p!.id),
                    payments: counted ? o.payments : (o.payments || []).concat(toLocalPayment(p!)),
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
        case 'status':
            return orders.map((o) => {
                if (o.id !== op.orderId || op.from.indexOf(o.status) < 0) return o
                return {
                    ...o, status: op.to, tracks_prep: true, pending: true,
                    prep_started_at: op.to === 'IN_PREP' ? op.at : o.prep_started_at,
                    ready_at: op.to === 'READY' ? op.at : o.ready_at,
                    dispatched_at: op.dispatch ? o.dispatched_at || op.at : o.dispatched_at,
                }
            })
        case 'queue_swap':
            return orders.map((o) => (o.id === op.orderId ? { ...o, queue_at: op.otherAt, pending: true }
                : o.id === op.otherId ? { ...o, queue_at: op.at, pending: true } : o))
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
export async function runOpRemote(supabase: SupabaseClient, op: PosOp, late: string | null = null): Promise<{ folio?: string; conflict?: string }> {
    // Un cambio hecho sin internet que llega con más de 5 min de retraso no debe avisar al cliente por WhatsApp:
    // se marca la escritura (ver supabase/offline-late-notices.sql).
    const L: { wa_late_at?: string } = late ? { wa_late_at: late } : {}
    switch (op.kind) {
        case 'open_register': {
            const r = op.register
            try {
                await q(supabase.from('cash_registers').insert({ ...r }))
            } catch (e) {
                if ((e as OpError).code !== '23505') throw e
                // ¿Ya se había guardado (respuesta perdida)? Entonces está bien.
                const mine = await q<{ id: string } | null>(supabase.from('cash_registers').select('id').eq('id', r.id).maybeSingle())
                if (!mine) throw new OpError('Ya tenías un turno abierto en otro dispositivo. Ciérralo o usa ese.', false, '23505')
            }
            return {}
        }
        case 'cash_move':
            await q(supabase.from('cash_movements').upsert(op.move, { onConflict: 'id', ignoreDuplicates: true }))
            return {}
        case 'report': {
            // Mejor esfuerzo: el reporte al dueño no debe frenar el corte. Solo se reintenta si no hubo red.
            try {
                await withTimeout(fetch('/api/cash/report', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ registerId: op.registerId, countedCash: op.countedCash, payroll: op.payroll, keepFloat: op.keepFloat, notes: op.notes }),
                }), 25_000)
            } catch (e) {
                throw new OpError(String((e as Error)?.message || e), true)
            }
            return {}
        }
        case 'close_register': {
            const c = op.close
            try {
                await q(supabase.rpc('close_cash_register', {
                    p_cash_register_id: c.registerId, p_counted_cash: c.countedCash, p_keep_float_amount: c.keepFloat,
                    p_closing_notes: c.notes, p_payroll_amount: c.payroll,
                }))
            } catch (e) {
                // Ya estaba cerrado (la respuesta anterior se perdió): bien.
                if (!/already closed/i.test((e as Error).message || '')) throw e
            }
            return {}
        }
        case 'create': {
            // Orden, productos y pago en una sola transacción; reenviarla devuelve el mismo folio.
            const folio = await q<string>(supabase.rpc('pos_create_order', {
                p_order: { ...op.order, ...L }, p_items: op.items, p_payment: op.payment,
            }))
            return { folio }
        }
        case 'add_items': {
            if (op.items.length) await q(supabase.from('order_items').upsert(op.items, { onConflict: 'id', ignoreDuplicates: true }))
            // Los totales (y el regreso a cocina) los resuelve la base al insertar los productos.
            const patch: Record<string, unknown> = { ...L }
            if (op.phone !== undefined) patch.customer_phone = op.phone
            if (Object.keys(patch).length) await q(supabase.from('orders').update(patch).eq('id', op.orderId))
            // Si la cuenta ya estaba Pagada (se le agregan productos después), vuelve a Abierta.
            if (op.reopen) await q(supabase.from('orders').update({ status: 'OPEN', ...L }).eq('id', op.orderId).eq('status', 'PAID'))
            return {}
        }
        case 'pay':
            if (op.payment) await q(supabase.from('payments').upsert(op.payment, { onConflict: 'id', ignoreDuplicates: true }))
            await q(supabase.from('orders').update({ status: 'PAID', ...(op.tracks ? { tracks_prep: true } : {}), ...L }).eq('id', op.orderId))
            return {}
        case 'cancel':
            await q(supabase.from('orders').update({ status: 'CANCELLED', cancel_reason: op.reason, ...L }).eq('id', op.orderId))
            return {}
        case 'close':
            await q(supabase.from('orders').update({ status: 'CLOSED', ...L }).eq('id', op.orderId))
            return {}
        case 'dispatch':
            await q(supabase.from('orders').update({ dispatched_at: op.at, ...L }).eq('id', op.orderId).is('dispatched_at', null))
            return {}
        case 'phone':
            await q(supabase.from('orders').update({ customer_phone: op.phone, ...L }).eq('id', op.orderId))
            return {}
        case 'details': {
            const fields = Object.keys(op.patch) as (keyof OrderDetailsPatch)[]
            if (!fields.length) return {}
            // Solo se escribe si nadie cambió esos mismos datos desde que se abrieron.
            let update = supabase.from('orders').update({ ...op.patch, ...L }).eq('id', op.orderId)
            if (op.base) for (const f of fields) {
                const before = op.base[f]
                update = before === null || before === undefined ? update.is(f, null) : update.eq(f, before)
            }
            const rows = await q<{ id: string }[]>(update.select('id'))
            if (rows.length) return {}
            const now = await q<Record<string, unknown> | null>(supabase.from('orders').select(fields.join(', ')).eq('id', op.orderId).maybeSingle())
            // Reenvío de algo ya guardado.
            if (now && fields.every((f) => String(now[f] ?? '') === String(op.patch[f] ?? ''))) return {}
            return { conflict: 'Otro equipo cambió estos datos. Revisa el pedido y vuelve a capturarlos.' }
        }
        case 'status': {
            const patch: Record<string, unknown> = { status: op.to, tracks_prep: true, ...L }
            if (op.to === 'IN_PREP') patch.prep_started_at = op.at
            if (op.to === 'READY') patch.ready_at = op.at
            if (op.dispatch) patch.dispatched_at = op.at
            // Condicionado al estado esperado: repetirlo, o que otro ya lo haya avanzado, no hace nada.
            await q(supabase.from('orders').update(patch).eq('id', op.orderId).in('status', op.from))
            return {}
        }
        case 'edit':
            await q(supabase.rpc('pos_edit_order', { p_edit: op.edit }))
            return {}
        case 'queue_swap': {
            const ok = await q<boolean>(supabase.rpc('pos_queue_swap', { p_a: op.orderId, p_a_at: op.at, p_b: op.otherId, p_b_at: op.otherAt }))
            return ok ? {} : { conflict: 'La fila cambió en otro equipo. Ya está actualizada; las ventas no se tocaron.' }
        }
    }
    return {}
}

/** Texto corto para la lista de cambios que no se pudieron subir. */
export function describeOp(op: PosOp): string {
    switch (op.kind) {
        case 'open_register': return `Apertura de caja ($${Number(op.register.opening_amount).toFixed(2)})`
        case 'cash_move': return `${op.move.type === 'in' ? 'Entrada' : 'Salida'} de efectivo ($${Number(op.move.amount).toFixed(2)}): ${op.move.reason}`
        case 'report': return 'Reporte del corte por WhatsApp'
        case 'close_register': return 'Corte de caja'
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
        case 'edit': return op.edit.cancel ? 'Cancelación de pedido' : 'Cambio en un pedido'
        case 'status': return op.to === 'OPEN' ? 'Deshacer «listo»' : op.to === 'IN_PREP' ? 'Empezar pedido' : op.to === 'READY' ? 'Pedido listo' : 'Entrega'
        case 'queue_swap': return 'Orden de la fila'
    }
    return 'Cambio'
}
