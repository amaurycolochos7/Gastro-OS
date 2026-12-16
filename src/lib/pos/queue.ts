// Reglas de la lista de pedidos, sin React ni red: se prueban solas.
// La preparación (estado) y el saldo son cosas independientes.
import type { LocalOrder, LocalOrderItem } from '@/lib/offline/pos-ops'
import { orderTotalOf } from '@/lib/offline/pos-ops'

export const cents = (n: number) => Math.round(Number(n || 0) * 100)
export const balanceOf = (o: LocalOrder) => Math.max(0, cents(orderTotalOf(o)) - cents(o.paid)) / 100
export const money = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Importe corto para listas: sin centavos cuando no hacen falta. */
export const shortMoney = (n: number) => (cents(n) % 100 === 0 ? '$' + Math.round(n).toLocaleString('en-US') : money(n))

export const arrivedAt = (o: LocalOrder) => o.queue_at || o.created_at
const byTime = (a: string, b: string) => Date.parse(a) - Date.parse(b)

/** Número para llamar: el asignado al crear; si no hay (pedido antiguo), el final del folio. */
export function callNumber(o: Pick<LocalOrder, 'call_number' | 'folio'>): string {
    if (o.call_number) return String(o.call_number)
    const m = /(\d+)$/.exec(o.folio || '')
    return m ? String(Number(m[1]) % 1000) : '—'
}
export const nameOf = (o: LocalOrder) => (o.customer_name || o.table_number || '').trim()
/** «43 Dani» o «43». */
export const whoOf = (o: LocalOrder) => [callNumber(o), nameOf(o)].filter(Boolean).join(' ')

/** Números que comparten dos pedidos abiertos (dos equipos sin internet): se distinguen con el folio. */
export function repeatedNumbers(orders: LocalOrder[]): Set<string> {
    const seen = new Set<string>()
    const twice = new Set<string>()
    for (const o of orders) {
        const n = callNumber(o)
        if (seen.has(n)) twice.add(n)
        seen.add(n)
    }
    return twice
}

export function nextCallNumber(orders: LocalOrder[], lastIssued: number): number {
    return orders.reduce((max, o) => Math.max(max, o.call_number || 0), lastIssued) + 1
}

export type Queue = {
    /** Listos: por la hora en que quedaron listos. */
    ready: LocalOrder[]
    preparing: LocalOrder[]
    /** Pendientes: por llegada, salvo que se hayan adelantado. */
    waiting: LocalOrder[]
    /** Ya entregados que todavía deben. */
    owed: LocalOrder[]
}

export function buildQueue(orders: LocalOrder[]): Queue {
    const q: Queue = { ready: [], preparing: [], waiting: [], owed: [] }
    for (const o of orders) {
        if (o.status === 'READY') q.ready.push(o)
        else if (o.status === 'IN_PREP') q.preparing.push(o)
        else if (o.status === 'OPEN' || o.status === 'PAID') q.waiting.push(o)
        else if (o.status === 'DELIVERED') {
            if (balanceOf(o) > 0) q.owed.push(o)
            else if (o.service_type === 'delivery' && !o.dispatched_at) q.ready.push(o)
        }
    }
    q.ready.sort((a, b) => byTime(a.ready_at || a.created_at, b.ready_at || b.created_at))
    q.preparing.sort((a, b) => byTime(a.prep_started_at || a.created_at, b.prep_started_at || b.created_at))
    q.waiting.sort((a, b) => byTime(arrivedAt(a), arrivedAt(b)) || byTime(a.created_at, b.created_at))
    q.owed.sort((a, b) => byTime(a.created_at, b.created_at))
    return q
}

export const queueSize = (q: Queue) => q.ready.length + q.preparing.length + q.waiting.length + q.owed.length

export type Action =
    | { kind: 'start' } | { kind: 'ready' } | { kind: 'deliver' } | { kind: 'collect' } | { kind: 'verify' }

/** La siguiente acción de un pedido. `unknown`: hay un cobro sin confirmar (no se puede cobrar ni cancelar a ciegas). */
export function nextAction(o: LocalOrder, unknown: boolean): Action {
    if (o.status === 'OPEN') return { kind: 'start' }
    if (o.status === 'IN_PREP') return { kind: 'ready' }
    if (unknown) return { kind: 'verify' }
    if (balanceOf(o) > 0) return { kind: 'collect' }
    return { kind: 'deliver' }
}

/** Productos agregados después de que la comanda ya estaba lista. */
export function isNewItem(o: LocalOrder, i: LocalOrderItem): boolean {
    return !!o.ready_at && !!i.created_at && Date.parse(i.created_at) > Date.parse(o.ready_at)
}

export function minutesSince(iso: string, now: number): number {
    return Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
}

/** Propuestas de efectivo (además de «Exacto»): billetes y redondeos útiles para ese total. */
export function cashSuggestions(total: number): number[] {
    if (!(total > 0)) return []
    const out: number[] = []
    for (const step of [50, 100, 500, 200, 1000]) {
        const v = Math.ceil(total / step) * step
        if (cents(v) > cents(total) && out.indexOf(v) < 0) out.push(v)
        if (out.length === 3) break
    }
    return out.sort((a, b) => a - b)
}

/** Aplica una tecla del teclado de importes. `fresh`: el valor era una propuesta y se reemplaza. */
export function keypad(value: string, key: string, fresh: boolean): string {
    if (key === 'del') return fresh ? '' : value.slice(0, -1)
    const base = fresh ? '' : value
    if (key === '.') return base.indexOf('.') >= 0 ? base : (base || '0') + '.'
    const next = base === '0' ? key : base + key
    return /^\d{0,6}(\.\d{0,2})?$/.test(next) ? next : base
}
