// Pedido hecho en la página del menú que llega por WhatsApp con su código (WEB-XXXXXX).
// El bot NO vuelve a preguntar nada: convierte el borrador en una solicitud normal del POS (wa_orders, 'pending') y le
// contesta al cliente con el resumen. De ahí en adelante el cajero lo acepta como cualquier pedido de WhatsApp.
import { botSendMessage, botSendTyping } from '../bot'
import { toWhatsApp } from '../phone'
import { E, mapsLink, money, moneyFull, orderHash } from './render'
import { emptyState, type ChatState, type OrderItem } from './types'
import { WEB_CODE_RE } from '@/lib/web-menu/types'
import { customerItemName } from '@/lib/print/item-label'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente de Supabase
type Db = { from: (t: string) => any }

/** Código de pedido web dentro del texto del cliente (null si no trae). */
export function parseWebCode(text: string): string | null {
    const m = WEB_CODE_RE.exec(text || '')
    return m ? m[1].toUpperCase() : null
}

type WebItem = { product_id: string; name: string; category?: string; price: number; quantity: number; notes: string }
type WebOrderRow = {
    id: string; code: string; business_id: string; status: string; service_type: 'delivery' | 'pickup'
    pickup_point: string | null; pickup_info: string | null; customer_name: string
    address: string | null; reference: string | null; location_lat: number | null; location_lng: number | null
    pay_with: number | null; items: WebItem[]; total: number; created_at: string
}

const EXPIRE_MS = 24 * 3_600_000
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

export function webOrderMessage(o: Pick<WebOrderRow, 'customer_name' | 'service_type' | 'pickup_point' | 'pickup_info' | 'address' | 'reference' | 'location_lat' | 'location_lng' | 'pay_with' | 'items' | 'total'>, businessName: string): string {
    const lines = (o.items || []).map(i => `${E.bullet} ${i.quantity}× ${customerItemName(i.name, i.category || null)} — ${money(i.price * i.quantity)}${i.notes ? `\n   _${i.notes}_` : ''}`)
    const where = o.service_type === 'delivery'
        ? [`${E.scooter} *A domicilio:* ${o.address || 'ubicación marcada en el mapa'}`, o.reference ? `Referencia: ${o.reference}` : '',
            o.location_lat != null && o.location_lng != null ? `Ubicación: ${mapsLink(Number(o.location_lat), Number(o.location_lng))}` : ''].filter(Boolean).join('\n')
        : `${E.pin} *Pasas a recogerlo:* ${o.pickup_point || businessName}${o.pickup_info ? ` (${o.pickup_info})` : ''}`
    const pay = o.service_type === 'delivery' && o.pay_with != null && Number(o.pay_with) > 0 ? `\n${E.cash} Pagas con ${money(Number(o.pay_with))}` : ''
    return [
        `¡Hola ${o.customer_name}! ${E.wave} Recibimos tu pedido de *${businessName}* hecho desde la página.`,
        '',
        lines.join('\n'),
        `*Total:* ${moneyFull(Number(o.total))}`,
        '',
        where + pay,
        '',
        `En breve te confirmamos tu pedido ${E.check} ¡Gracias!`,
    ].join('\n')
}

async function say(sessionKey: string, phone: string, text: string) {
    try {
        void botSendTyping(sessionKey, toWhatsApp(phone)).catch(() => undefined)
        await sleep(1_800)
        await botSendMessage(sessionKey, toWhatsApp(phone), text)
    } catch (e) {
        console.error('[web-menu] no pude contestar:', (e as Error).message)
    }
}

/** Reclama el borrador, lo manda al POS y le contesta al cliente. */
export async function handleWebOrder(db: Db, args: { businessId: string; businessName: string; sessionKey: string; phone: string; code: string }): Promise<string> {
    const { businessId, businessName, sessionKey, phone, code } = args
    const now = new Date()
    const { data: found } = await db.from('web_orders').select('*').eq('code', code).eq('business_id', businessId).maybeSingle()
    const row = found as WebOrderRow | null
    if (!row || row.status !== 'draft' || now.getTime() - new Date(row.created_at).getTime() > EXPIRE_MS) {
        await say(sessionKey, phone, `No encontré ese pedido, o ya se había enviado ${E.thanks} Si quieres pedir, arma tu pedido otra vez en el menú y mándalo por aquí.`)
        return 'web:no_encontrado'
    }
    // «Reclamar» el borrador: dos mensajes con el mismo código no crean dos pedidos.
    const { data: claimed } = await db.from('web_orders').update({ status: 'sent', phone, sent_at: now.toISOString() })
        .eq('id', row.id).eq('status', 'draft').select('id').maybeSingle()
    if (!claimed) return 'web:repetido'

    const { data: req, error } = await db.from('wa_orders').insert({
        business_id: businessId, phone, customer_name: row.customer_name, service_type: row.service_type, source: 'web',
        address: row.address, delivery_reference: row.reference,
        location_lat: row.location_lat, location_lng: row.location_lng, pay_with: row.pay_with,
        pickup_point: row.pickup_point, pickup_info: row.pickup_info,
        items: row.items.map(i => ({ product_id: i.product_id, name: i.name, price: i.price, quantity: i.quantity, notes: i.notes })), total: row.total, status: 'pending',
    }).select('id').single()
    if (error || !req) {
        console.error('[web-menu] no pude mandar el pedido al POS:', error?.message)
        await db.from('web_orders').update({ status: 'draft', phone: null, sent_at: null }).eq('id', row.id)
        await say(sessionKey, phone, `Tuve un problema para registrar tu pedido ${E.thanks} En un momento alguien del equipo te escribe por aquí para tomarlo.`)
        return 'web:error'
    }
    await db.from('web_orders').update({ wa_order_id: req.id }).eq('id', row.id)

    // El chat queda como un pedido ya confirmado: si después agrega algo, el bot lo suma a este mismo pedido.
    const items: OrderItem[] = row.items.map(i => ({ productId: i.product_id, quantity: i.quantity, notes: i.notes || '', ing: i.notes ? 'custom' as const : 'all' as const }))
    const state: ChatState = {
        ...emptyState(), stage: 'confirmed', items, sentItems: items, serviceType: row.service_type,
        address: row.address || '', reference: row.reference || '', location: row.location_lat != null && row.location_lng != null ? { lat: Number(row.location_lat), lng: Number(row.location_lng), label: '' } : null,
        customerName: row.customer_name, pay: row.pay_with != null ? { kind: 'amount', amount: Number(row.pay_with) } : { kind: 'unknown', amount: 0 },
        greeted: true, waOrderId: req.id as string, confirmedAt: now.toISOString(),
    }
    state.summaryHash = orderHash(state)
    await db.from('wa_bot_chats').upsert({
        business_id: businessId, phone, state, history: [{ role: 'assistant', content: 'Pedido recibido desde la página del menú.' }],
        paused_until: null, last_in_at: now.toISOString(), last_out_at: now.toISOString(), updated_at: now.toISOString(),
    }, { onConflict: 'business_id,phone' })

    await say(sessionKey, phone, webOrderMessage(row, businessName))
    return 'web:enviado'
}
