import type { CashRegisterSummary } from '@/lib/types'

/**
 * Cuadre y reporte del turno. UNA sola fuente para la pantalla de cierre, el texto de WhatsApp
 * y el ticket: así lo que ve el cajero es exactamente lo que recibe el dueño.
 */

export const money = (n: number) => {
    const v = Math.round((Number(n) || 0) * 100) / 100
    const [int, dec] = Math.abs(v).toFixed(2).split('.')
    return `${v < 0 ? '-' : ''}$${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec}`
}

/** Comisión de la terminal por pago con tarjeta. La absorbe el negocio: al cliente no se le cobra nada. */
export type CardFeeConfig = {
    /** Comisión en %, sin IVA (Mercado Pago Point: 3.5). */
    percent: number
    /** IVA en % que se cobra sobre la comisión (México: 16). */
    vatPercent: number
}

export const DEFAULT_CARD_FEE: CardFeeConfig = { percent: 3.5, vatPercent: 16 }

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

export type CardFee = {
    /** Cobrado con tarjeta (lo que pagaron los clientes). */
    gross: number
    commission: number
    vat: number
    /** commission + vat: lo que se queda la terminal. */
    total: number
    /** gross − total: lo que le cae al negocio. */
    net: number
    /** Texto de la tarifa: "3.5% + IVA". */
    label: string
}

/** Descuento de la terminal sobre lo cobrado con tarjeta (estimado: comisión y su IVA, redondeados al centavo). */
export function computeCardFee(cardSales: number, cfg: CardFeeConfig = DEFAULT_CARD_FEE): CardFee {
    const gross = round2(cardSales)
    const commission = round2(gross * (cfg.percent / 100))
    const vat = round2(commission * (cfg.vatPercent / 100))
    const total = round2(commission + vat)
    const pct = `${Number(cfg.percent.toFixed(2))}%`
    return { gross, commission, vat, total, net: round2(gross - total), label: cfg.vatPercent > 0 ? `${pct} + IVA` : pct }
}

export type ShiftCloseInput = {
    /** Efectivo contado en el cajón. */
    countedCash: number
    /** Sueldo que se retira de la caja y que AÚN no está registrado en el resumen. */
    payroll: number
    /** Fondo que se deja para el siguiente turno. */
    keepFloat: number
}

export type ShiftBalance = {
    startAmount: number
    cashSales: number
    cashIn: number
    /** Gastos y salidas a mano, SIN el sueldo. */
    otherOut: number
    /** Sueldo total del turno (ya registrado + el que se está capturando). */
    payroll: number
    refunds: number
    /** Lo que debe haber en el cajón. */
    expected: number
    counted: number
    /** counted − expected: negativo = faltan, positivo = sobran. */
    difference: number
    keepFloat: number
    /** Lo que se entrega al dueño al cerrar. */
    deliver: number
}

/** Cuadre de efectivo. `summary.expected_cash` ya incluye el sueldo registrado; aquí se resta el pendiente. */
export function computeBalance(summary: CashRegisterSummary, input: ShiftCloseInput): ShiftBalance {
    const t = summary.totals
    const payrollRegistered = t.payroll_out || 0
    const payroll = payrollRegistered + (input.payroll || 0)
    const refunds = (t.refunds_by_method?.cash || 0) + (t.voids_by_method?.cash || 0)
    const expected = summary.expected_cash - (input.payroll || 0)
    const difference = Math.round((input.countedCash - expected) * 100) / 100
    return {
        startAmount: summary.start_amount,
        cashSales: t.sales_by_method?.cash || 0,
        cashIn: t.cash_in,
        otherOut: Math.max(0, t.cash_out - payrollRegistered),
        payroll,
        refunds,
        expected,
        counted: input.countedCash,
        difference,
        keepFloat: input.keepFloat,
        deliver: Math.max(0, input.countedCash - input.keepFloat),
    }
}

export type ShiftReportInput = {
    businessName: string
    cashierName: string
    openedAt: string
    closedAt: string
    summary: CashRegisterSummary
    close: ShiftCloseInput
    notes?: string
    /** Tarifa de la terminal; si falta, se usa la de Mercado Pago (3.5% + IVA). */
    cardFee?: CardFeeConfig
}

/** Respuesta de get_shift_extras(): extras vendidos por categoría. */
export type ShiftExtras = { category: string; extras: { name: string; qty: number; amount: number }[]; items: { name: string; extras_amount: number }[] }[]

/** Suma al resumen los extras vendidos (si no hay, el resumen queda igual). No toca ningún total. */
export function mergeShiftExtras(summary: CashRegisterSummary, extras: ShiftExtras | null | undefined): CashRegisterSummary {
    if (!extras || extras.length === 0 || !summary.products) return summary
    const byCat = new Map(extras.map((e) => [e.category, e] as const))
    return {
        ...summary,
        products: summary.products.map((g) => {
            const e = byCat.get(g.category)
            if (!e) return g
            const perItem = new Map(e.items.map((i) => [i.name, i.extras_amount] as const))
            return { ...g, extras: e.extras, items: g.items.map((it) => ({ ...it, extras_amount: perItem.get(it.name) ?? 0 })) }
        }),
    }
}

/** Importe de un producto SIN sus extras (los extras se muestran aparte). */
export const itemNet = (it: { amount: number; extras_amount?: number }) => Math.round((it.amount - (it.extras_amount || 0)) * 100) / 100

const pieces = (n: number) => `${n} ${n === 1 ? 'pieza' : 'piezas'}`

function dateLine(openedAt: string, closedAt: string) {
    const o = new Date(openedAt), c = new Date(closedAt)
    // Zona fija: el reporte se arma en el servidor (UTC) y debe leerse en hora de México.
    const tz = 'America/Mexico_City'
    const day = c.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz })
    const hm = (d: Date) => d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz })
    return `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${hm(o)} a ${hm(c)}`
}

/** Texto del reporte para WhatsApp (formato *negritas* de WhatsApp). */
export function buildShiftReport(i: ShiftReportInput): string {
    const s = i.summary
    const b = computeBalance(s, i.close)
    const L: string[] = []

    L.push(`*CIERRE DE TURNO · ${i.businessName}*`)
    L.push(dateLine(i.openedAt, i.closedAt))
    L.push(`Cajero: ${i.cashierName}`)
    L.push('')

    const salesTotal = s.sales_total ?? Object.values(s.totals.sales_by_method || {}).reduce((a, v) => a + (v || 0), 0)
    const orders = s.orders_count ?? 0
    L.push(`*VENTAS: ${money(salesTotal)}*${orders ? ` (${orders} ${orders === 1 ? 'venta' : 'ventas'})` : ''}`)
    const m = s.totals.sales_by_method || {}
    if (m.cash) L.push(`• Efectivo: ${money(m.cash)}`)
    if (m.card) L.push(`• Tarjeta: ${money(m.card)}`)
    if (m.transfer) L.push(`• Transferencia: ${money(m.transfer)}`)
    if (m.card) {
        const f = computeCardFee(m.card, i.cardFee)
        L.push('')
        L.push('*TARJETA (comisión de la terminal)*')
        L.push(`Cobrado con tarjeta: ${money(f.gross)}`)
        L.push(`− Comisión Mercado Pago (${f.label}): ${money(f.total)}`)
        L.push(`*Te quedan de tarjeta: ${money(f.net)}*`)
        L.push('_La comisión la absorbe el negocio; al cliente no se le cobra._')
    }
    L.push('')

    const groups = s.products || []
    if (groups.length > 0) {
        const total = groups.reduce((a, g) => a + g.qty, 0)
        L.push(`*LO QUE SE VENDIÓ* (${pieces(total)})`)
        for (const g of groups) {
            L.push(`*${g.category}: ${g.qty} · ${money(g.amount)}*`)
            for (const it of g.items) L.push(`   ${it.name} × ${it.qty} — ${money(itemNet(it))}`)
            for (const ex of g.extras || []) L.push(`   + ${ex.name} × ${ex.qty} — ${money(ex.amount)}`)
        }
        L.push('')
    }

    const staff = s.staff_meals
    if (staff && staff.qty > 0) {
        L.push(`*CONSUMO DEL PERSONAL* (${pieces(staff.qty)}, no cuenta como venta ni gasto)`)
        for (const it of staff.items) L.push(`• ${it.qty} × ${it.name}${it.for ? ` — ${it.for}` : ''}`)
        L.push('')
    }

    L.push('*CUADRE DE CAJA*')
    L.push(`Fondo inicial: ${money(b.startAmount)}`)
    L.push(`+ Ventas en efectivo: ${money(b.cashSales)}`)
    if (b.cashIn) L.push(`+ Entradas: ${money(b.cashIn)}`)
    if (b.otherOut) L.push(`− Gastos y salidas: ${money(b.otherOut)}`)
    if (b.refunds) L.push(`− Devoluciones y anulaciones: ${money(b.refunds)}`)
    if (b.payroll) L.push(`− Sueldo retirado: ${money(b.payroll)}`)
    L.push(`*Debe haber: ${money(b.expected)}*`)
    L.push(`Contado: ${money(b.counted)}`)
    if (Math.abs(b.difference) < 0.005) L.push('*CUADRA PERFECTO*')
    else if (b.difference < 0) L.push(`*ATENCIÓN: FALTAN ${money(-b.difference)}*`)
    else L.push(`*ATENCIÓN: SOBRAN ${money(b.difference)}*`)
    L.push(`Se deja de fondo: ${money(b.keepFloat)}`)
    L.push(`Se entrega: ${money(b.deliver)}`)

    if (i.notes && i.notes.trim()) {
        L.push('')
        L.push(`Notas: ${i.notes.trim()}`)
    }
    return L.join('\n')
}
