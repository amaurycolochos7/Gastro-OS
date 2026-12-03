// Imagen (PNG) del ticket de compra para mandarla por WhatsApp. Solo servidor.
//
// Se dibuja con `next/og` (satori + resvg, ya incluidos en Next): no necesita navegador, ni fuentes
// del sistema, ni dependencias nuevas. Cada renglón tiene alto fijo (los nombres largos se parten
// en líneas antes de dibujar), así el alto de la imagen se calcula exacto y no sobra papel en blanco.
//
// Sin emojis a propósito: satori los baja de internet y la imagen no debe depender de la red.
import { ImageResponse } from 'next/og'
import { createAdminClient } from '@/lib/supabase/admin'
import { fmtMoney, resolvePrintSettings, wrap } from '@/lib/print/ticket'
import { ticketItemName } from '@/lib/print/item-label'

const W = 640
const PAD = 36 // margen interno del papel
const FRAME = 20 // marco gris alrededor
const NAME_CHARS = 25

const SERVICE: Record<string, string> = { dine_in: 'En el local', takeaway: 'Para llevar', delivery: 'A domicilio' }
const METHOD: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }

const INK = '#1c1c1e'
const MUTED = '#6e6e73'
const LINE = '#c7c7cc'
const GREEN = '#1f8a4c'

// El tipo de letra incluido solo trae peso normal: el "negrita" se logra con un contorno fino.
const bold = { WebkitTextStroke: '0.9px #1c1c1e' } as const

function fmtDate(iso: string | null | undefined): string {
    if (!iso) return ''
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'America/Mexico_City', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(d).map(x => [x.type, x.value]))
    return `${p.day}/${p.month}/${p.year}  ${p.hour}:${p.minute}`
}

type Row = { h: number; node: React.ReactNode }

/** Línea punteada entre secciones. */
const divider = (key: string): Row => ({
    h: 28,
    node: <div key={key} style={{ display: 'flex', height: 28, alignItems: 'center' }}>
        <div style={{ display: 'flex', flex: 1, borderTop: `2px dashed ${LINE}` }} />
    </div>,
})

const textRow = (key: string, text: string, o: { size?: number; color?: string; strong?: boolean; center?: boolean; h?: number } = {}): Row => {
    const size = o.size ?? 24
    const h = o.h ?? Math.round(size * 1.45)
    return {
        h,
        node: <div key={key} style={{
            display: 'flex', height: h, alignItems: 'center', justifyContent: o.center ? 'center' : 'flex-start',
            fontSize: size, color: o.color ?? INK, ...(o.strong ? bold : {}),
        }}>{text}</div>,
    }
}

const pairRow = (key: string, left: string, right: string, o: { size?: number; color?: string; strong?: boolean } = {}): Row => {
    const size = o.size ?? 24
    const h = Math.round(size * 1.5)
    const style = { fontSize: size, color: o.color ?? INK, ...(o.strong ? bold : {}) }
    return {
        h,
        node: <div key={key} style={{ display: 'flex', height: h, alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', ...style }}>{left}</div>
            <div style={{ display: 'flex', ...style }}>{right}</div>
        </div>,
    }
}

export type TicketImage = { png: Buffer; width: number; height: number }

/** Datos de la orden tal como los pinta el ticket (mismas columnas que lib/print/server.ts → loadTicketData). */
async function loadData(businessId: string, orderId: string) {
    const db = createAdminClient()
    const [{ data: order }, { data: items }, { data: payments }, { data: biz }, { data: ps }] = await Promise.all([
        db.from('orders')
            .select('id, folio, created_at, service_type, table_number, customer_name, subtotal_snapshot, discount_amount, discount_reason, total_snapshot, status')
            .eq('id', orderId).eq('business_id', businessId).is('deleted_at', null).maybeSingle(),
        db.from('order_items').select('name_snapshot, quantity, price_snapshot, notes, products(categories(name))')
            .eq('order_id', orderId).eq('business_id', businessId),
        db.from('payments').select('amount, method, paid_at').eq('order_id', orderId).eq('business_id', businessId)
            .eq('status', 'paid').is('deleted_at', null).order('paid_at'),
        db.from('businesses').select('name').eq('id', businessId).maybeSingle(),
        db.from('print_settings').select('settings').eq('business_id', businessId).maybeSingle(),
    ])
    if (!order) return null
    return {
        order,
        businessName: (biz?.name as string | undefined) || '',
        settings: resolvePrintSettings(ps?.settings),
        items: (items ?? []).map(i => ({
            name: i.name_snapshot as string, quantity: Number(i.quantity), price: Number(i.price_snapshot), notes: i.notes as string | null,
            category: (i.products as unknown as { categories: { name: string } | null } | null)?.categories?.name ?? null,
        })),
        payments: (payments ?? []).map(p => ({ amount: Number(p.amount), method: p.method as string })),
    }
}

/** Dibuja el ticket de una orden. Devuelve null si la orden ya no existe. */
export async function renderTicketImage(businessId: string, orderId: string): Promise<TicketImage | null> {
    const data = await loadData(businessId, orderId)
    if (!data) return null
    const { order, items, payments, settings } = data

    const rows: Row[] = []
    const add = (...r: Row[]) => rows.push(...r)

    // ── Encabezado ──
    const name = (settings.business_name || data.businessName || 'GastroOS').toUpperCase()
    wrap(name, 22).slice(0, 2).forEach((l, i) => add(textRow(`n${i}`, l, { size: 34, strong: true, center: true, h: 46 })))
    if (settings.tagline) add(textRow('tag', settings.tagline.slice(0, 44), { size: 21, color: MUTED, center: true }))
    if (settings.address) wrap(settings.address, 40).slice(0, 2).forEach((l, i) => add(textRow(`ad${i}`, l, { size: 20, color: MUTED, center: true })))
    if (settings.phone) add(textRow('tel', `Tel. ${settings.phone}`, { size: 20, color: MUTED, center: true }))
    add({ h: 12, node: <div key="sp0" style={{ display: 'flex', height: 12 }} /> })
    add(textRow('title', 'TICKET DE COMPRA', { size: 22, color: MUTED, center: true }))
    add(divider('d0'))

    // ── Pedido ──
    add(pairRow('folio', `Folio ${order.folio}`, fmtDate(order.created_at), { size: 23, strong: true }))
    const service = SERVICE[order.service_type || 'dine_in'] || 'En el local'
    const label = (order.table_number || '').trim()
    add(textRow('svc', order.service_type === 'dine_in' && label ? `${service} · Mesa ${label}` : service, { size: 23, color: MUTED }))
    if (order.customer_name) add(textRow('cli', `Cliente: ${order.customer_name}`.slice(0, 42), { size: 23, color: MUTED }))
    add(divider('d1'))

    // ── Productos ──
    items.forEach((it, i) => {
        const qty = Math.max(1, Math.round(Number(it.quantity) || 1))
        const lines = wrap(ticketItemName(it.name || 'Producto', it.category), NAME_CHARS)
        const amount = Math.round(Number(it.price) * qty * 100) / 100
        const lh = 33
        const h = lines.length * lh
        add({
            h,
            node: <div key={`it${i}`} style={{ display: 'flex', height: h, fontSize: 24 }}>
                <div style={{ display: 'flex', width: 62, color: MUTED }}>{qty}×</div>
                <div style={{ display: 'flex', flex: 1, flexDirection: 'column' }}>
                    {lines.map((l, j) => <div key={j} style={{ display: 'flex', height: lh, alignItems: 'center' }}>{l}</div>)}
                </div>
                <div style={{ display: 'flex', width: 140, justifyContent: 'flex-end' }}>{fmtMoney(amount)}</div>
            </div>,
        })
        if (it.notes && String(it.notes).trim()) {
            wrap(String(it.notes), 34).slice(0, 2).forEach((l, j) => add({
                h: 28,
                node: <div key={`nt${i}_${j}`} style={{ display: 'flex', height: 28, paddingLeft: 62, fontSize: 20, color: MUTED }}>{l}</div>,
            }))
        }
        add({ h: 8, node: <div key={`g${i}`} style={{ display: 'flex', height: 8 }} /> })
    })
    add(divider('d2'))

    // ── Totales ──
    const itemsTotal = items.reduce((s, i) => s + Number(i.price) * Math.max(1, Math.round(Number(i.quantity) || 1)), 0)
    const discount = Number(order.discount_amount) || 0
    const total = order.total_snapshot != null ? Number(order.total_snapshot) : itemsTotal - discount
    if (discount > 0) {
        add(pairRow('sub', 'Subtotal', fmtMoney(order.subtotal_snapshot != null ? Number(order.subtotal_snapshot) : itemsTotal), { size: 23, color: MUTED }))
        add(pairRow('dsc', order.discount_reason ? `Descuento (${order.discount_reason})`.slice(0, 34) : 'Descuento', `-${fmtMoney(discount)}`, { size: 23, color: MUTED }))
    }
    add(pairRow('tot', 'TOTAL', fmtMoney(total), { size: 34, strong: true }))
    payments.forEach((p, i) => add(pairRow(`pay${i}`, `Pagado · ${METHOD[p.method] || p.method}`, fmtMoney(p.amount), { size: 22, color: GREEN })))

    // ── Pie ──
    add(divider('d3'))
    add(textRow('thx', '¡Gracias por tu preferencia!', { size: 28, strong: true, center: true, h: 44 }))
    const footer = (settings.footer || '').trim()
    if (footer && !/^gracias por su preferencia$/i.test(footer)) add(textRow('foot', footer.slice(0, 50), { size: 21, color: MUTED, center: true }))
    add({ h: 6, node: <div key="end" style={{ display: 'flex', height: 6 }} /> })

    const contentH = rows.reduce((s, r) => s + r.h, 0)
    const height = contentH + PAD * 2 + FRAME * 2

    const image = new ImageResponse(
        <div style={{ display: 'flex', width: W, height, background: '#eceef2', padding: FRAME }}>
            <div style={{
                display: 'flex', flexDirection: 'column', width: W - FRAME * 2, height: height - FRAME * 2,
                background: '#ffffff', borderRadius: 22, padding: PAD, color: INK,
            }}>
                {rows.map(r => r.node)}
            </div>
        </div>,
        { width: W, height },
    )
    return { png: Buffer.from(await image.arrayBuffer()), width: W, height }
}
