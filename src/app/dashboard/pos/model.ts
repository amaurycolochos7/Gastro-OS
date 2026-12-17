// Tipos y funciones puras del punto de venta (sin React).
import type { Product, Category, CashRegister, PaymentMethod, ProductExtra } from '@/lib/types'
import type { LocalEdit, LocalOrder, LocalOrderItem, LocalPayment, OrderDetailsPatch } from '@/lib/offline/pos-ops'
import { normalizePhone } from '@/lib/whatsapp/phone'

// ── Types ──

/** Extra elegido en una línea (copia de nombre y precio: no cambia si luego editan el catálogo). */
export interface ItemExtra { id: string; name: string; price: number }

export interface OrderItem {
    /** Identidad propia de la línea: dos líneas del mismo producto con notas distintas nunca se mezclan. */
    lineId: string
    product: Product
    quantity: number
    notes?: string
    extras?: ItemExtra[]
    /** Renglón que ya está guardado en el pedido que se modifica, tal como estaba. */
    sent?: { id: string; quantity: number; price: number; notes: string }
}

/** Precio de UNA unidad: producto + extras. */
export const unitPrice = (i: OrderItem) => i.product.price + (i.extras || []).reduce((s, e) => s + e.price, 0)
/** Notas que viajan a cocina, ticket y reportes: extras primero ("+ Extra queso") y luego las notas escritas. */
export const composeNotes = (i: OrderItem): string | undefined =>
    [(i.extras || []).map(e => `+ ${e.name}`).join(', '), i.notes].filter(Boolean).join(' · ') || undefined
/** Lo ya guardado, como líneas editables. Conserva el precio que tenía aunque la carta haya cambiado. */
export function linesFromOrder(o: OpenOrder, products: Product[], extrasFor: (p: Product) => ProductExtra[]): OrderItem[] {
    return o.items.map((i, k) => {
        const found = products.find((p) => p.id === i.product_id)
        const catalog = found ? extrasFor(found) : []
        const parts = (i.notes || '').split(' · ').filter(Boolean)
        let extras: ItemExtra[] = []
        if (parts.length && parts[0].indexOf('+ ') === 0) {
            const names = parts[0].split(', ').map((n) => n.replace(/^\+ /, ''))
            const hit = names.map((n) => catalog.find((e) => e.name === n))
            if (hit.every(Boolean)) {
                extras = (hit as ProductExtra[]).map((e) => ({ id: e.id, name: e.name, price: e.price }))
                parts.shift()
            }
        }
        const price = Number(i.price_snapshot)
        const base = round2(price - extras.reduce((s, e) => s + e.price, 0))
        const product = { ...(found || { id: i.product_id || `gone-${k}`, category_id: null }), name: i.name_snapshot, price: base } as Product
        const line: OrderItem = { lineId: i.id || `line-${k}`, product, quantity: i.quantity, notes: parts.join(' · ') || undefined, extras: extras.length ? extras : undefined }
        line.sent = { id: i.id || '', quantity: i.quantity, price, notes: composeNotes(line) || '' }
        return line
    })
}

/** Una unidad al configurarla: qué se le quita, qué extras lleva y la nota escrita. */
export interface UnitChoice { sin: string[]; extras: ItemExtra[]; note: string }
export const emptyUnit = (): UnitChoice => ({ sin: [], extras: [], note: '' })

/** «Sin cebolla, tomate · bien cocida» → lo que se quita y la nota. Solo cuenta lo que está configurado. */
export function parseNotes(notes: string | undefined, ingredients: string[]): { sin: string[]; note: string } {
    const sin: string[] = []
    const rest: string[] = []
    for (const part of (notes || '').split(' · ').filter(Boolean)) {
        const names = part.indexOf('Sin ') === 0 ? part.slice(4).split(', ') : []
        const hit = names.map((n) => ingredients.find((i) => i.toLowerCase() === n.toLowerCase()))
        if (names.length && hit.every(Boolean)) sin.push(...(hit as string[]))
        else rest.push(part)
    }
    return { sin, note: rest.join(' · ') }
}
export const noteOf = (u: UnitChoice): string | undefined =>
    [u.sin.length ? `Sin ${u.sin.join(', ').toLowerCase()}` : '', u.note.trim()].filter(Boolean).join(' · ') || undefined

const sameLine = (a: OrderItem, b: OrderItem) => a.product.id === b.product.id && Math.abs(unitPrice(a) - unitPrice(b)) < 0.005 && (composeNotes(a) || '') === (composeNotes(b) || '')

/** Lo de una unidad, leído de su renglón. */
export function unitOf(line: OrderItem, ingredients: string[]): UnitChoice {
    const parsed = parseNotes(line.notes, ingredients)
    return { sin: parsed.sin, extras: line.extras || [], note: parsed.note }
}

const isPlain = (l: OrderItem) => !l.notes && !(l.extras && l.extras.length)

/** Suma una «con todo». No toca los renglones ya guardados: lo nuevo va aparte y se cobra como nuevo. */
export function addUnit(lines: OrderItem[], product: Product, newLineId: () => string): OrderItem[] {
    const line: OrderItem = { lineId: '', product, quantity: 1 }
    const at = lines.findIndex((l) => !l.sent && sameLine(l, line))
    if (at < 0) return lines.concat({ ...line, lineId: newLineId() })
    return lines.map((l, i) => (i === at ? { ...l, quantity: l.quantity + 1 } : l))
}

/** «−»: quita primero una unidad sin cambios (de lo recién agregado antes que de lo ya guardado). */
export function removeOne(lines: OrderItem[], productId: string): OrderItem[] {
    const mine = lines.filter((l) => l.product.id === productId).reverse()
    const target = mine.find((l) => !l.sent && isPlain(l)) || mine.find(isPlain) || mine[0]
    return target ? dropUnit(lines, target.lineId) : lines
}

export function dropUnit(lines: OrderItem[], lineId: string): OrderItem[] {
    return lines.map((l) => (l.lineId === lineId ? { ...l, quantity: l.quantity - 1 } : l)).filter((l) => l.quantity > 0)
}

/**
 * Cambia UNA unidad de un renglón. Si el renglón tiene varias, la cambiada sale a un renglón propio; si queda igual
 * que otro, se juntan. Así abrir sin tocar (o deshacer el cambio) nunca mueve lo guardado ni parte el ticket.
 * La unidad que se cambia conserva siempre el mismo `lineId` (el editor no pierde el foco al escribir la nota).
 */
export function changeUnit(lines: OrderItem[], lineId: string, unit: UnitChoice, newLineId: () => string): OrderItem[] {
    const at = lines.findIndex((l) => l.lineId === lineId)
    if (at < 0) return lines
    const line = lines[at]
    const changed: OrderItem = { ...line, notes: noteOf(unit), extras: unit.extras.length ? unit.extras : undefined }
    if ((composeNotes(changed) || '') === (composeNotes(line) || '') && Math.abs(unitPrice(changed) - unitPrice(line)) < 0.005) return lines
    const next = lines.slice()
    let mine = changed
    if (line.quantity > 1) {
        mine = { ...changed, quantity: 1, sent: undefined }
        next.splice(at, 1, { ...line, lineId: newLineId(), quantity: line.quantity - 1 }, mine)
    } else next[at] = mine
    // Juntar con un renglón igual: primero el guardado al que le falta esa unidad, luego uno nuevo.
    const twins = next.filter((l) => l.lineId !== lineId && sameLine(l, mine))
    const twin = twins.find((l) => l.sent && l.quantity < l.sent.quantity) || twins.find((l) => !l.sent) || twins[0]
    if (!twin || (mine.sent && twin.sent)) return next
    const merged = { ...(mine.sent ? mine : twin), lineId, quantity: mine.quantity + twin.quantity }
    return next.filter((l) => l !== twin).map((l) => (l === mine ? merged : l))
}

export type LineDiff = {
    /** Líneas nuevas (o renglones que cambiaron de precio): se agregan completas. */
    add: OrderItem[]
    remove: { item_id: string; quantity: number; name: string }[]
    notes: { item_id: string; notes: string; name: string }[]
}

/** Qué hay que quitar, agregar y anotar para que el pedido quede como está en pantalla. */
export function diffLines(original: OrderItem[], lines: OrderItem[]): LineDiff {
    const d: LineDiff = { add: [], remove: [], notes: [] }
    const now = new Map(lines.filter((l) => l.sent).map((l) => [l.sent!.id, l] as const))
    for (const o of original) {
        const sent = o.sent!
        const l = now.get(sent.id)
        if (!l) { d.remove.push({ item_id: sent.id, quantity: sent.quantity, name: o.product.name }); continue }
        if (Math.abs(unitPrice(l) - sent.price) > 0.004) {
            d.remove.push({ item_id: sent.id, quantity: sent.quantity, name: o.product.name })
            d.add.push(l)
            continue
        }
        const notes = composeNotes(l) || ''
        if (l.quantity < sent.quantity) d.remove.push({ item_id: sent.id, quantity: sent.quantity - l.quantity, name: o.product.name })
        else if (l.quantity > sent.quantity) d.add.push({ ...l, quantity: l.quantity - sent.quantity, sent: undefined })
        if (notes !== sent.notes) d.notes.push({ item_id: sent.id, notes, name: o.product.name })
    }
    return { ...d, add: d.add.concat(lines.filter((l) => !l.sent)) }
}
export const hasChanges = (d: LineDiff) => d.add.length + d.remove.length + d.notes.length > 0

export const sameExtras = (a?: ItemExtra[], b?: ItemExtra[]) => (a?.length || 0) === 0 && (b?.length || 0) === 0

export type OpenOrderItem = LocalOrderItem

export interface CustomerHit {
    id: string
    name: string | null
    phone: string | null
    orders_count: number
    customer_addresses: { address: string; reference: string | null; last_used_at: string | null }[] | null
}

/** Direcciones del cliente, la más reciente primero. En la orden se muestran 2; el resto en "Ver más". */
export const recentAddresses = (c: CustomerHit | null) =>
    (c?.customer_addresses ?? [])
        .slice()
        .sort((a, b) => String(b.last_used_at ?? '').localeCompare(String(a.last_used_at ?? '')))
export const VISIBLE_ADDRESSES = 2
/** Cuentas abiertas que se dibujan de inicio (el resto, con «Ver las N restantes»). */
export const VISIBLE_ORDERS = 24

/** Cuenta abierta (con lo pagado y si tiene cambios sin subir): ver lib/offline/pos-ops.ts */
export type OpenOrder = LocalOrder

export interface CompletedOrder {
    folio: string
    orderId: string
    items: OrderItem[]
    subtotal: number
    discountAmount: number
    discountReason: string
    total: number
    paymentMethod: PaymentMethod
    serviceType: 'dine_in' | 'takeaway' | 'delivery'
    date: string
    cashReceived?: number
    changeAmount?: number
    /** Lo cobrado ahora (menos que el total si fue solo una parte). */
    charged: number
    number: number
    who: string
}

export type ServiceType = 'dine_in' | 'takeaway' | 'delivery'
export type RealtimeStatus = 'live' | 'connecting' | 'error'

export const OPEN_STATUSES = ['OPEN', 'IN_PREP', 'READY', 'PAID']
/** Además de las abiertas: entregadas sin cobrar o a domicilio sin salir (últimos 7 días). */
export const openOrdersFilter = () => {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString()
    return `status.in.(${OPEN_STATUSES.join(',')}),and(status.eq.DELIVERED,is_paid.eq.false,created_at.gte.${since}),and(status.eq.DELIVERED,service_type.eq.delivery,dispatched_at.is.null,created_at.gte.${since})`
}
export const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Datos de una cuenta abierta que el cajero cambió al retomarla (solo lo que realmente cambió).
 * Sirve para corregir nombre, teléfono, tipo de servicio, dirección, referencia y "paga con".
 * Si algo está mal escrito devuelve `error` y no se guarda nada.
 */
export function orderEditPatch(
    o: OpenOrder,
    f: { label: string; phone: string; serviceType: ServiceType; address: string; reference: string; payWith: string },
): { patch: OrderDetailsPatch; error: string | null } {
    const patch: OrderDetailsPatch = {}
    const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim()

    const typed = f.phone.trim()
    const phone = typed ? normalizePhone(typed) : null
    if (typed && !phone) return { patch, error: 'El teléfono debe tener 10 dígitos (o déjalo vacío)' }
    if ((phone ?? null) !== (o.customer_phone ?? null)) patch.customer_phone = phone

    // "Mesa / nombre" sirve para las dos cosas: "Mesa 4" o "12" no es un nombre para saludar.
    const label = f.label.trim()
    if (!same(label, o.table_number)) {
        patch.table_number = label || null
        patch.customer_name = label && !/^(mesa\s*)?#?\d+$/i.test(label) ? label : null
    }

    if (f.serviceType !== ((o.service_type as ServiceType) || 'dine_in')) patch.service_type = f.serviceType

    if (f.serviceType === 'delivery') {
        const address = f.address.trim()
        const reference = f.reference.trim()
        if (!same(address, o.delivery_address)) patch.delivery_address = address || null
        if (!same(reference, o.delivery_reference)) patch.delivery_reference = reference || null
        const payTyped = f.payWith.trim()
        const pay = payTyped ? Number(payTyped.replace(/[$,\s]/g, '')) : null
        if (payTyped && (pay === null || !Number.isFinite(pay) || pay < 0)) return { patch, error: '"Paga con" debe ser una cantidad (o déjalo vacío)' }
        const newPay = pay ? round2(pay) : null
        const oldPay = o.pay_with != null && Number(o.pay_with) > 0 ? Number(o.pay_with) : null
        if (newPay !== oldPay) patch.pay_with = newPay
    } else {
        // Si dejó de ser a domicilio, ya no aplican dirección ni "paga con".
        if (o.delivery_address) patch.delivery_address = null
        if (o.delivery_reference) patch.delivery_reference = null
        if (o.pay_with != null) patch.pay_with = null
    }
    return { patch, error: null }
}

export type BaseData = {
    business: { operation_mode: string | null; kitchen_enabled: boolean | null; name: string | null } | null
    register: CashRegister | null
    cats: Category[]
    prods: Product[]
    extras?: ProductExtra[]
    agent: boolean
    /** Impresión encendida (interruptor "Imprimir" del POS) */
    printEnabled?: boolean
    ingredients?: { list: string[]; categories: string[] }
}

export type ServerOrder = Omit<OpenOrder, 'items' | 'paid' | 'paymentIds' | 'payments'> & {
    order_items: OpenOrderItem[] | null
    payments: (LocalPayment & { status: string; deleted_at: string | null })[] | null
    order_edits?: LocalEdit[] | null
}

export const toLocalOrder = ({ order_items, payments, order_edits, ...o }: ServerOrder): OpenOrder => {
    const paid = (payments || []).filter(p => p.status === 'paid' && !p.deleted_at)
    return {
        ...o, items: order_items || [],
        edits: (order_edits || []).slice().sort((a, b) => a.created_at.localeCompare(b.created_at)), paid: round2(paid.reduce((t, p) => t + Number(p.amount), 0)), paymentIds: paid.map(p => p.id),
        payments: paid.map(({ id, amount, method, paid_at, cash_received, reference }) => ({ id, amount: Number(amount), method, paid_at, cash_received, reference })),
    }
}

/** Botones rápidos de efectivo: exacto + siguientes montos redondos (p. ej. 87 → 87, 90, 100, 200). */
export function quickCashAmounts(total: number): number[] {
    if (!(total > 0)) return []
    const out = [Math.round(total * 100) / 100]
    for (const step of [10, 50, 100, 200, 500, 1000]) {
        const v = Math.ceil(total / step) * step
        if (v > total + 0.004 && !out.includes(v)) out.push(v)
        if (out.length >= 4) break
    }
    return out
}


/** Lo que tenía la orden en los campos que se van a cambiar (para no pisar cambios de otro equipo). */
export function baseOf(o: OpenOrder, patch: OrderDetailsPatch): OrderDetailsPatch {
    const base: Record<string, unknown> = {}
    const row = o as unknown as Record<string, unknown>
    for (const key of Object.keys(patch)) base[key] = row[key] ?? null
    return base as OrderDetailsPatch
}
