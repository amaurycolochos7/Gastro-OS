// Caja sin internet: turno, movimientos y corte.
//
// Todo lo que se hace con la caja pasa por la cola de cambios (outbox), igual que las ventas, y se sube en
// orden: primero abrir el turno, luego ventas y movimientos, al final el corte. La pantalla muestra lo del
// servidor + lo pendiente de este dispositivo, así que se ve igual con o sin internet.
//
// El corte oficial SIEMPRE lo calcula el servidor (close_cash_register) cuando ya subieron todas las ventas.
// Sin internet, la pantalla muestra un cálculo ESTIMADO hecho con:
//   · la última foto del resumen del servidor (se renueva con internet, sobre todo tras cada cobro), y
//   · lo hecho en este dispositivo que aún no sube (cobros y movimientos).

import type { SupabaseClient } from '@supabase/supabase-js'
import type { CashMovement, CashProductGroup, CashRegister, CashRegisterSummary } from '@/lib/types'
import { kvGet, kvSet, newId } from './store'
import { applyOpLocal, type CashMoveRow, type LocalOrder, type PosOp, type RegisterRow } from './pos-ops'
import { enqueue, pendingOps } from './outbox'
import { openKey, baseKey, loadCached } from './pos-cache'
import { withTimeout } from './net'

const regKey = (biz: string, uid: string) => `cash:reg:${biz}:${uid}`
const sumKey = (registerId: string) => `cash:sum:${registerId}`
const round2 = (n: number) => Math.round(n * 100) / 100

/** Último turno abierto que el servidor nos dijo (o null si no había). */
export async function saveServerRegister(biz: string, uid: string, reg: CashRegister | null): Promise<void> {
    await kvSet(regKey(biz, uid), { t: Date.now(), reg })
}
export async function loadServerRegister(biz: string, uid: string): Promise<{ known: boolean; reg: CashRegister | null }> {
    const v = await kvGet<{ t: number; reg: CashRegister | null }>(regKey(biz, uid))
    return v ? { known: true, reg: v.reg } : { known: false, reg: null }
}

const toRegister = (r: RegisterRow): CashRegister => ({
    id: r.id, business_id: r.business_id, branch_id: r.branch_id ?? undefined, status: 'open', opened_by: r.opened_by, opened_at: r.opened_at,
    opening_amount: r.opening_amount, closed_by: null, closed_at: null, expected_cash: null, counted_cash: null,
    difference: null, keep_float_amount: null, withdrawn_cash: null, closing_notes: null, expected_cash_snapshot: null,
    requires_review: false, reviewed_by: null, reviewed_at: null, count_breakdown: null, summary_snapshot: null, deleted_at: null,
})

/** El turno abierto de este usuario: lo del servidor + abrir/cerrar hechos aquí que aún no suben. */
export function effectiveRegister(ops: PosOp[], serverReg: CashRegister | null, userId: string, branchId?: string | null): CashRegister | null {
    let reg = serverReg && serverReg.status === 'open' ? serverReg : null
    for (const op of ops) {
        // Un turno abierto sin internet en otra sucursal no cuenta aquí (los anteriores a las sucursales no traen sucursal).
        if (op.kind === 'open_register' && op.register.opened_by === userId && (!branchId || !op.register.branch_id || op.register.branch_id === branchId)) reg = toRegister(op.register)
        else if (op.kind === 'close_register' && reg && reg.id === op.close.registerId) reg = null
    }
    return reg
}

/** ¿Hay un corte de este turno esperando subirse? */
export function hasPendingClose(ops: PosOp[], registerId: string): boolean {
    return ops.some((o) => o.kind === 'close_register' && o.close.registerId === registerId)
}

/** Movimientos de efectivo hechos aquí que aún no suben (para mostrarlos junto a los del servidor). */
export function pendingMovements(ops: PosOp[], registerId: string): CashMovement[] {
    return ops
        .filter((o): o is Extract<PosOp, { kind: 'cash_move' }> => o.kind === 'cash_move' && o.move.cash_register_id === registerId)
        .map((o) => ({ ...o.move, kind: 'manual' as const, deleted_at: null }))
}

/** Cobros hechos aquí en este turno que aún no suben. */
export function pendingPayments(ops: PosOp[], registerId: string) {
    const out: { id: string; order_id: string; amount: number; method: string; paid_at: string; folio: string }[] = []
    for (const o of ops) {
        if (o.kind === 'create' && o.payment && o.payment.cash_register_id === registerId) {
            out.push({ id: o.payment.id, order_id: o.order.id, amount: o.payment.amount, method: o.payment.method, paid_at: o.payment.paid_at, folio: o.localFolio })
        } else if (o.kind === 'pay' && o.payment && o.payment.cash_register_id === registerId) {
            out.push({ id: o.payment.id, order_id: o.orderId, amount: o.payment.amount, method: o.payment.method, paid_at: o.payment.paid_at, folio: '' })
        }
    }
    return out
}

// ── Foto del resumen del servidor ──
export async function saveSummarySnapshot(summary: CashRegisterSummary): Promise<void> {
    await kvSet(sumKey(summary.register_id), { t: Date.now(), summary })
}
export async function loadSummarySnapshot(registerId: string): Promise<{ t: number; summary: CashRegisterSummary } | null> {
    return kvGet<{ t: number; summary: CashRegisterSummary }>(sumKey(registerId))
}

let lastRefresh = 0
/** Renueva la foto del resumen (con internet). Barato y sin molestar: como máximo una vez cada 15 s. */
export async function refreshSummarySnapshot(supabase: SupabaseClient, registerId: string, force = false): Promise<void> {
    if (!force && Date.now() - lastRefresh < 15_000) return
    lastRefresh = Date.now()
    try {
        const { data, error } = await withTimeout(supabase.rpc('get_cash_register_summary', { p_cash_register_id: registerId }), 12_000)
        if (!error && data) await saveSummarySnapshot(data as CashRegisterSummary)
    } catch { /* sin internet: queda la foto anterior */ }
}

/**
 * Resumen del turno hecho en el dispositivo (estimado): la foto del servidor + lo pendiente de subir.
 * Para un turno abierto sin internet no hay foto y es exacto: todo lo del turno está en este dispositivo.
 */
export async function buildLocalSummary(biz: string, uid: string, register: CashRegister, ops: PosOp[]): Promise<{ summary: CashRegisterSummary; estimated: boolean; snapshotAt: number | null }> {
    const snap = await loadSummarySnapshot(register.id)
    const base = snap?.summary ?? null
    const openedHere = ops.some((o) => o.kind === 'open_register' && o.register.id === register.id)
    const start = base?.start_amount ?? Number(register.opening_amount) ?? 0

    // Producto → categoría (de la copia del menú del POS)
    const cached = await loadCached<{ cats?: { id: string; name: string }[]; prods?: { id: string; category_id: string | null }[] }>(baseKey(biz, uid))
    const catName = new Map((cached?.cats || []).map((c) => [c.id, c.name] as const))
    const catOf = new Map((cached?.prods || []).map((p) => [p.id, (p.category_id && catName.get(p.category_id)) || 'Otros'] as const))

    const methods: Record<string, number> = { ...(base?.totals.sales_by_method || {}) }
    let salesTotal = base?.sales_total ?? 0
    let ordersCount = base?.orders_count ?? 0
    let cashIn = base?.totals.cash_in ?? 0
    let cashOut = base?.totals.cash_out ?? 0
    const groups = new Map<string, { qty: number; amount: number; items: Map<string, { qty: number; amount: number }> }>()
    for (const g of base?.products || []) {
        groups.set(g.category, { qty: g.qty, amount: g.amount, items: new Map(g.items.map((i) => [i.name, { qty: i.qty, amount: i.amount }] as const)) })
    }
    const addItems = (items: { name_snapshot: string; quantity: number; price_snapshot: number; product_id?: string | null }[]) => {
        for (const it of items) {
            const cat = (it.product_id && catOf.get(it.product_id)) || 'Otros'
            const g = groups.get(cat) || { qty: 0, amount: 0, items: new Map() }
            const amt = round2(Number(it.price_snapshot) * it.quantity)
            g.qty += it.quantity; g.amount = round2(g.amount + amt)
            const cur = g.items.get(it.name_snapshot) || { qty: 0, amount: 0 }
            cur.qty += it.quantity; cur.amount = round2(cur.amount + amt)
            g.items.set(it.name_snapshot, cur)
            groups.set(cat, g)
        }
    }

    // Cuentas abiertas tal como las conoce el dispositivo, avanzando op por op para ver sus productos al cobrar
    let orders: LocalOrder[] = ((await loadCached<LocalOrder[]>(openKey(biz))) || []).slice()
    const counted = new Set<string>()
    for (const op of ops) {
        if (op.kind === 'create' && op.payment && op.payment.cash_register_id === register.id) {
            methods[op.payment.method] = round2((methods[op.payment.method] || 0) + op.payment.amount)
            salesTotal = round2(salesTotal + op.payment.amount)
            if (!counted.has(op.order.id)) { counted.add(op.order.id); ordersCount += 1; addItems(op.items) }
        } else if (op.kind === 'pay' && op.payment && op.payment.cash_register_id === register.id) {
            methods[op.payment.method] = round2((methods[op.payment.method] || 0) + op.payment.amount)
            salesTotal = round2(salesTotal + op.payment.amount)
            const prior = orders.find((o) => o.id === op.orderId)
            if (!counted.has(op.orderId) && (!prior || prior.paymentIds.length === 0)) {
                counted.add(op.orderId); ordersCount += 1
                if (prior) addItems(prior.items)
            }
        } else if (op.kind === 'cash_move' && op.move.cash_register_id === register.id) {
            if (op.move.type === 'in') cashIn = round2(cashIn + op.move.amount)
            else cashOut = round2(cashOut + op.move.amount)
        }
        orders = applyOpLocal(orders, op)
    }

    const products: CashProductGroup[] = Array.from(groups.entries())
        .map(([category, g]) => ({
            category, qty: g.qty, amount: g.amount,
            items: Array.from(g.items.entries()).map(([name, v]) => ({ name, qty: v.qty, amount: v.amount })).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
        }))
        .sort((a, b) => b.qty - a.qty || a.category.localeCompare(b.category))

    const refunds = base?.totals.refunds_by_method || {}
    const voids = base?.totals.voids_by_method || {}
    const expected = round2(start + (methods.cash || 0) + cashIn - cashOut - (refunds.cash || 0) - (voids.cash || 0))

    const summary: CashRegisterSummary = {
        version: 2,
        generated_at: new Date().toISOString(),
        register_id: register.id,
        period: { opened_at: register.opened_at, closed_at: null },
        totals: {
            sales_by_method: methods, cash_in: cashIn, cash_out: cashOut, payroll_out: base?.totals.payroll_out ?? 0,
            refunds_by_method: refunds, voids_by_method: voids,
        },
        sales_total: salesTotal,
        orders_count: ordersCount,
        products,
        staff_meals: base?.staff_meals ?? { qty: 0, amount: 0, items: [] },
        expected_cash: expected,
        start_amount: start,
        warnings: base?.warnings ?? [],
    }
    // Exacto solo si el turno nació en este dispositivo; con foto del servidor es una estimación.
    return { summary, estimated: !(openedHere && !base), snapshotAt: snap?.t ?? null }
}

// ── Acciones (todas van a la cola) ──
export async function queueOpenRegister(biz: string, uid: string, amount: number, branchId: string | null): Promise<RegisterRow> {
    const register: RegisterRow = { id: newId(), business_id: biz, branch_id: branchId, opened_by: uid, opened_at: new Date().toISOString(), opening_amount: round2(amount), status: 'open' }
    await enqueue({ kind: 'open_register', register }, biz)
    return register
}

export async function queueMovement(biz: string, uid: string, registerId: string, type: 'in' | 'out', amount: number, reason: string): Promise<CashMoveRow> {
    const move: CashMoveRow = { id: newId(), cash_register_id: registerId, business_id: biz, type, amount: round2(amount), reason, created_by: uid, created_at: new Date().toISOString() }
    await enqueue({ kind: 'cash_move', move }, biz)
    return move
}

export async function queueClose(biz: string, input: { registerId: string; countedCash: number; keepFloat: number; payroll: number; notes: string | null; sendReport: boolean }): Promise<void> {
    if (input.sendReport) {
        await enqueue({ kind: 'report', registerId: input.registerId, countedCash: input.countedCash, payroll: input.payroll, keepFloat: input.keepFloat, notes: input.notes || '' }, biz)
    }
    await enqueue({
        kind: 'close_register',
        close: { registerId: input.registerId, countedCash: input.countedCash, keepFloat: input.keepFloat, payroll: input.payroll, notes: input.notes, at: new Date().toISOString() },
    }, biz)
}

/** Atajo: operaciones pendientes del negocio. */
export const opsFor = pendingOps
