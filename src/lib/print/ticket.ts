// Ticket de venta: arma UN documento y lo renderiza a
//   - texto plano (vista previa en pantalla)
//   - ESC/POS     (impresora térmica, vía el agente de Windows)
//
// Portado de MotoPartes (apps/api/src/lib/ticket.js) y adaptado a restaurante.
// Todo es puro (sin base de datos ni red) para poder probarlo y usarlo en la vista previa.

import { ticketItemName } from './item-label'

export type PrintSettings = {
    business_name: string
    tagline: string
    address: string
    phone: string
    footer: string
    paper_cols: 48 | 32
    accents: boolean
    copies: number
    auto_print: boolean
    show_customer: boolean
    /** Impresión encendida. La apaga/prende ventas desde el POS (api/print/enabled). */
    enabled: boolean
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
    business_name: '',
    tagline: '',
    address: '',
    phone: '',
    footer: 'Gracias por su preferencia',
    paper_cols: 48,
    accents: false,
    copies: 1,
    auto_print: true,
    show_customer: true,
    enabled: true,
}

/** Mezcla lo guardado con los valores por defecto y normaliza tipos. */
export function resolvePrintSettings(raw: unknown): PrintSettings {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const str = (k: keyof PrintSettings, max: number) =>
        typeof r[k] === 'string' ? (r[k] as string).slice(0, max) : (DEFAULT_PRINT_SETTINGS[k] as string)
    const bool = (k: keyof PrintSettings) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (DEFAULT_PRINT_SETTINGS[k] as boolean))
    const copies = Math.min(3, Math.max(1, Math.round(Number(r.copies) || DEFAULT_PRINT_SETTINGS.copies)))
    return {
        business_name: str('business_name', 60),
        tagline: str('tagline', 60),
        address: str('address', 120),
        phone: str('phone', 30),
        footer: str('footer', 120),
        paper_cols: Number(r.paper_cols) === 32 ? 32 : 48,
        accents: bool('accents'),
        copies,
        auto_print: bool('auto_print'),
        show_customer: bool('show_customer'),
        enabled: bool('enabled'),
    }
}

// ───────────────────────── utilidades de texto ─────────────────────────

// CP850 (la tabla "ESC t 2" de casi todas las térmicas) para el español.
const CP850: Record<string, number> = {
    'á': 0xA0, 'é': 0x82, 'í': 0xA1, 'ó': 0xA2, 'ú': 0xA3, 'ñ': 0xA4, 'Ñ': 0xA5,
    '¿': 0xA8, '¡': 0xAD, 'ü': 0x81, 'Ü': 0x9A, 'Á': 0xB5, 'É': 0x90, 'Í': 0xD6,
    'Ó': 0xE0, 'Ú': 0xE9,
}

/** Quita acentos y todo lo que no sea ASCII imprimible. */
export function fold(s: unknown): string {
    return String(s ?? '')
        .replace(/ñ/g, 'n').replace(/Ñ/g, 'N')
        .replace(/¿/g, '?').replace(/¡/g, '!')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(/[–—]/g, '-').replace(/[“”«»]/g, '"').replace(/[‘’]/g, "'")
        .replace(/[^\x20-\x7e\n]/g, '')
}

/** Deja los acentos del español y quita lo demás (para impresoras con CP850). */
export function keepSpanish(s: unknown): string {
    return String(s ?? '')
        .replace(/[–—]/g, '-').replace(/[“”«»]/g, '"').replace(/[‘’]/g, "'")
        .split('').map(ch => (ch === '\n' || (ch >= ' ' && ch <= '~') || CP850[ch] !== undefined ? ch : '')).join('')
}

/** Corta en líneas de ancho `w` respetando palabras; las muy largas se parten. */
export function wrap(text: string, w: number): string[] {
    const out: string[] = []
    for (const para of String(text ?? '').split('\n')) {
        let line = ''
        for (let word of para.split(/\s+/).filter(Boolean)) {
            while (word.length > w) {
                if (line) { out.push(line); line = '' }
                out.push(word.slice(0, w))
                word = word.slice(w)
            }
            if (!line) line = word
            else if (line.length + 1 + word.length <= w) line += ' ' + word
            else { out.push(line); line = word }
        }
        if (line) out.push(line)
    }
    return out
}

const center = (s: string, w: number) => {
    const t = s.length > w ? s.slice(0, w) : s
    return ' '.repeat(Math.floor((w - t.length) / 2)) + t
}
const lr = (l: string, r: string, w: number) => {
    const space = w - l.length - r.length
    if (space >= 1) return l + ' '.repeat(space) + r
    return (l.slice(0, Math.max(0, w - r.length - 1)) + ' ' + r).slice(0, w)
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

/** $1,234.50 — sin Intl para que no dependa del ICU del servidor. */
export function fmtMoney(n: number): string {
    const v = round2(n)
    const [int, dec] = Math.abs(v).toFixed(2).split('.')
    return `${v < 0 ? '-' : ''}$${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${dec}`
}
const fmtNum = (n: number) => fmtMoney(n).slice(1)

/** 961xxxxx05 */
export function maskPhone(phone: string | null | undefined): string {
    const d = String(phone ?? '').replace(/\D/g, '').slice(-10)
    if (d.length < 7) return ''
    return d.slice(0, 3) + 'x'.repeat(d.length - 5) + d.slice(-2)
}

function fmtDateTime(date: string | Date | null | undefined, tz = 'America/Mexico_City'): string {
    if (!date) return ''
    const d = date instanceof Date ? date : new Date(date)
    if (Number.isNaN(d.getTime())) return ''
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-GB', {
            timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
        }).formatToParts(d).map(p => [p.type, p.value]),
    )
    return `${parts.day}/${parts.month}/${parts.year} ${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`
}

const SERVICE: Record<string, string> = { dine_in: 'En local', takeaway: 'Para llevar', delivery: 'A domicilio' }
const METHODS: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }

// ───────────────────────── armado del documento ─────────────────────────

/** big: letra doble (alto y ancho) en la térmica; el texto ya viene centrado a cols/2. */
export type DocItem = { text: string; bold?: boolean; big?: boolean }
export type TicketDoc = { cols: number; items: DocItem[] }

export type TicketInput = {
    businessName: string
    settings: PrintSettings
    order: {
        folio: string
        created_at: string
        service_type: string | null
        table_number: string | null
        customer_name: string | null
        customer_phone: string | null
        subtotal_snapshot: number | null
        discount_amount: number | null
        discount_reason: string | null
        total_snapshot: number | null
        status: string
        /** Pedidos por teléfono (llevar / domicilio). */
        delivery_address?: string | null
        delivery_reference?: string | null
        /** Con cuánto paga el cliente: el repartidor lleva el cambio. */
        pay_with?: number | null
    }
    /** `category`: nombre de la categoría del producto; si el nombre no lo dice, se antepone abreviada. */
    items: { name: string; quantity: number; price: number; notes?: string | null; category?: string | null }[]
    payments: { amount: number; method: string; paid_at: string | null }[]
    /** Solo para el ticket del cobro recién hecho (no se guarda en la base). */
    cash?: { received?: number | null; change?: number | null }
    now?: Date
}

export function buildTicketDoc(input: TicketInput, opts: { accents?: boolean } = {}): TicketDoc {
    const { settings, order } = input
    const cols = settings.paper_cols === 32 ? 32 : 48
    const accents = opts.accents ?? settings.accents ?? false
    const T = (s: unknown) => (accents ? keepSpanish(s) : fold(s))

    const items: DocItem[] = []
    const push = (text: string, bold = false) => items.push({ text, bold })
    const rule = (ch = '-') => push(ch.repeat(cols))
    const pushCentered = (text: string, bold = false) => wrap(T(text), cols).forEach(l => push(center(l, cols), bold))

    // Encabezado (compacto: una sola línea separadora)
    pushCentered(T(settings.business_name || input.businessName || 'GASTROOS').toUpperCase(), true)
    if (settings.tagline) pushCentered(settings.tagline)
    if (settings.address) wrap(T(settings.address), cols).slice(0, 2).forEach(l => push(center(l, cols)))
    if (settings.phone) pushCentered(`Tel. ${settings.phone}`)
    rule('=')

    // Cuánto falta por cobrar (se usa arriba para el aviso y abajo para el detalle)
    const paidSoFar = round2(input.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0))
    const totalForBalance = order.total_snapshot != null
        ? Number(order.total_snapshot)
        : round2(input.items.reduce((s, i) => s + Number(i.price) * Math.max(1, Math.round(Number(i.quantity) || 1)), 0) - (Number(order.discount_amount) || 0))
    const unpaid = order.status !== 'CANCELLED' && totalForBalance > 0 && totalForBalance - paidSoFar > 0.005
    const isToGo = order.service_type === 'delivery' || order.service_type === 'takeaway'
    const half = Math.floor(cols / 2)
    const pushBig = (text: string) => items.push({ text: center(T(text).slice(0, half), half), bold: true, big: true })

    // Pedido
    const folioLine = `FOLIO ${order.folio}`
    const when = fmtDateTime(order.created_at)
    if (folioLine.length + when.length + 1 <= cols) push(lr(folioLine, when, cols), true)
    else { push(folioLine, true); push(when) }
    const label = (order.table_number || '').trim()
    const service = T(SERVICE[order.service_type || 'dine_in'] || 'En local')
    push(label && order.service_type === 'dine_in'
        ? lr(service, T(`Mesa: ${label}`).slice(0, cols - service.length - 1), cols)
        : service)
    // Pedido por teléfono sin cobrar: lo primero que ve el repartidor.
    if (unpaid && isToGo) {
        rule()
        pushBig('NO PAGADO')
    }
    if (settings.show_customer || isToGo) {
        // Para llevar / domicilio el repartidor necesita poder llamar: teléfono completo.
        const d = String(order.customer_phone ?? '').replace(/\D/g, '').slice(-10)
        const phone = isToGo && d.length === 10 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : maskPhone(order.customer_phone)
        const name = order.customer_name ? T(order.customer_name) : ''
        const tel = phone ? `Tel: ${phone}` : ''
        if (name && tel && name.length + tel.length + 1 <= cols) push(lr(name, tel, cols), isToGo)
        else {
            if (name) wrap(T(`Cliente: ${name}`), cols).slice(0, 2).forEach(l => push(l))
            if (tel) push(tel, isToGo)
        }
    }
    if (order.delivery_address && String(order.delivery_address).trim()) {
        wrap(T(`ENTREGAR EN: ${order.delivery_address}`), cols).slice(0, 4).forEach((l, i) => push(l, i === 0))
    }
    if (order.delivery_reference && String(order.delivery_reference).trim()) {
        wrap(T(`Ref: ${order.delivery_reference}`), cols).slice(0, 3).forEach(l => push(l))
    }
    rule()

    // Productos
    const wide = cols >= 42
    const dw = cols - 16 // CANT(4) + espacio + desc + espacio + IMPORTE(10)
    if (wide) push(`CANT ${'DESCRIPCION'.padEnd(dw)} ${'IMPORTE'.padStart(10)}`.slice(0, cols), true)
    else push('DESCRIPCION', true)
    let computed = 0
    for (const it of input.items) {
        const q = Math.max(1, Math.round(Number(it.quantity) || 1))
        const amount = round2(Number(it.price) * q)
        computed += amount
        const desc = wrap(T(ticketItemName(it.name || 'Producto', it.category)), wide ? dw : cols - 2)
        if (wide) {
            const first = desc.shift() || ''
            push(`${String(q).padEnd(4)} ${first.padEnd(dw)} ${fmtNum(amount).padStart(10)}`)
            desc.forEach(l => push(`     ${l}`))
        } else {
            desc.forEach(l => push(l))
            push(lr(`  ${q} x ${fmtNum(Number(it.price))}`, fmtNum(amount), cols))
        }
        if (it.notes && String(it.notes).trim()) {
            wrap(T(`> ${it.notes}`), cols - 5).slice(0, 2).forEach(l => push(`     ${l}`))
        }
    }
    rule()

    // Totales
    const subtotal = order.subtotal_snapshot != null ? Number(order.subtotal_snapshot) : computed
    const discount = Number(order.discount_amount) || 0
    const total = order.total_snapshot != null ? Number(order.total_snapshot) : round2(subtotal - discount)
    if (discount > 0) {
        push(lr('Subtotal:', fmtMoney(subtotal), cols))
        push(lr('Descuento:', `-${fmtMoney(discount)}`, cols))
        if (order.discount_reason) wrap(T(`(${order.discount_reason})`), cols).slice(0, 1).forEach(l => push(l))
    }
    push(lr('TOTAL:', fmtMoney(total), cols), true)

    // Pagos
    const paid = round2(input.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0))
    if (input.payments.length) {
        input.payments.forEach(p => push(lr(`Pago (${METHODS[p.method] || 'Otro'})`, fmtMoney(Number(p.amount)), cols)))
        if (input.cash?.received != null && input.cash.received > 0) {
            push(lr('Recibido:', fmtMoney(input.cash.received), cols))
            push(lr('Cambio:', fmtMoney(input.cash.change ?? Math.max(0, input.cash.received - total)), cols), true)
        }
    }
    const balance = Math.max(0, round2(total - paid))
    if (order.status === 'CANCELLED') {
        pushCentered('*** CANCELADA ***', true)
    } else if (total > 0 && balance <= 0) {
        pushCentered('*** PAGADO ***', true)
    } else if (total > 0) {
        // No pagado: lo que el repartidor / cajero debe cobrar y el cambio que debe llevar.
        // (Para llevar / domicilio el aviso grande ya salió arriba: no se repite.)
        if (!(unpaid && isToGo)) pushBig('NO PAGADO')
        push(lr('COBRAR:', fmtMoney(balance), cols), true)
        const payWith = order.pay_with != null ? Number(order.pay_with) : null
        if (payWith != null && Number.isFinite(payWith) && payWith > 0) {
            push(lr('Paga con:', fmtMoney(payWith), cols))
            const change = round2(payWith - balance)
            push(lr(change >= 0 ? 'LLEVAR CAMBIO:' : 'FALTAN:', fmtMoney(Math.abs(change)), cols), true)
        }
    }
    rule()

    if (settings.footer) pushCentered(settings.footer)
    pushCentered('Este ticket no es factura.')
    return { cols, items }
}

/** Ticket de prueba para verificar que la impresora y el ancho están bien. */
export function buildTestDoc(settings: PrintSettings, businessName: string): TicketDoc {
    const cols = settings.paper_cols === 32 ? 32 : 48
    const items: DocItem[] = []
    const push = (text: string, bold = false) => items.push({ text, bold })
    const line = (ch: string) => push(ch.repeat(cols))
    line('=')
    push(center('PRUEBA DE IMPRESION', cols), true)
    push(center(fold(settings.business_name || businessName || 'GastroOS').toUpperCase().slice(0, cols), cols))
    line('=')
    wrap('Si lees esto completo, la impresora y el ancho del papel estan bien.', cols).forEach(l => push(l))
    push('')
    push('1234567890'.repeat(5).slice(0, cols))
    push('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.padEnd(cols, '.').slice(0, cols))
    push(lr('Izquierda', 'Derecha', cols))
    if (settings.accents) push('Acentos: á é í ó ú ñ Ñ ¿ ¡')
    push('')
    push(center('Listo. Impresora conectada', cols), true)
    line('=')
    return { cols, items }
}

export function sampleTicketInput(settings: PrintSettings, businessName: string): TicketInput {
    const now = new Date()
    return {
        businessName,
        settings,
        now,
        order: {
            folio: 'GOS-0042', created_at: now.toISOString(), service_type: 'takeaway', table_number: null,
            customer_name: 'Juan Pérez', customer_phone: '9611234505', subtotal_snapshot: 345, discount_amount: 20,
            discount_reason: 'Cliente frecuente', total_snapshot: 325, status: 'PAID',
        },
        items: [
            { name: 'Doble con queso', quantity: 2, price: 110, notes: 'una sin cebolla', category: 'Hamburguesas' },
            { name: 'Grandes', quantity: 1, price: 65, category: 'Papas' },
            { name: 'Refresco 600 ml', quantity: 2, price: 30, category: 'Bebidas' },
        ],
        payments: [{ amount: 325, method: 'cash', paid_at: now.toISOString() }],
        cash: { received: 500, change: 175 },
    }
}

// ───────────────────────── renderizadores ─────────────────────────

export function toPlainText(doc: TicketDoc): string {
    // La letra doble se simula espaciando las letras y centrando en todo el ancho.
    return doc.items.map(it => (it.big ? center(it.text.trim().split('').join(' '), doc.cols) : it.text)).join('\n')
}

function encodeLine(text: string, accents: boolean): number[] {
    const bytes: number[] = []
    for (const ch of text) {
        const c = ch.codePointAt(0)!
        if (c >= 0x20 && c <= 0x7e) bytes.push(c)
        else if (accents && CP850[ch] !== undefined) bytes.push(CP850[ch])
        else bytes.push(0x3f) // '?'
    }
    return bytes
}

/** ESC/POS para térmicas de 80/58 mm. Devuelve los bytes. */
export function toEscPos(doc: TicketDoc, { accents = false, cut = 'full' as 'full' | 'partial' | 'none' } = {}): Uint8Array {
    const out: number[] = []
    const b = (...bytes: number[]) => out.push(...bytes)
    b(0x1b, 0x40)                       // ESC @   reiniciar
    if (accents) b(0x1b, 0x74, 0x02)    // ESC t 2 tabla PC850
    b(0x1b, 0x61, 0x00)                 // alinear izquierda
    for (const it of doc.items) {
        if (it.big) b(0x1d, 0x21, 0x11)  // GS ! 0x11: doble alto y doble ancho
        if (it.bold) b(0x1b, 0x45, 0x01)
        out.push(...encodeLine(it.text, accents))
        if (it.bold) b(0x1b, 0x45, 0x00)
        if (it.big) b(0x1d, 0x21, 0x00)
        b(0x0a)
    }
    b(0x0a, 0x0a, 0x0a, 0x0a)           // avance para que el corte no pase por el texto
    if (cut === 'full') b(0x1d, 0x56, 0x00)
    else if (cut === 'partial') b(0x1d, 0x56, 0x01)
    return Uint8Array.from(out)
}
