// Crea el BORRADOR de un pedido hecho en la página del menú. Todo se valida y se precia aquí, en el servidor:
// de la página solo se toman ids y cantidades.
import { randomInt } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadPublicMenu } from './data'
import { customerItemName } from '@/lib/print/item-label'
import { mapsLink } from '@/lib/whatsapp/chatbot/render'
import { WEB_CODE_ALPHABET, webCodeMessage, type WebOrderInput, type WebOrderResult } from './types'

const MAX_LINES = 25
const MAX_QTY = 20
const round2 = (n: number) => Math.round(n * 100) / 100
const clean = (s: unknown, max: number) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
const fail = (error: string, status = 400): WebOrderResult => ({ ok: false, error, status })

// Tope por dirección IP (en memoria del servidor): un abuso no llena la base de borradores.
const hits = new Map<string, number[]>()
function allowed(ip: string): boolean {
    const now = Date.now()
    const recent = (hits.get(ip) || []).filter(t => now - t < 3_600_000)
    if (recent.length >= 8) { hits.set(ip, recent); return false }
    recent.push(now); hits.set(ip, recent)
    if (hits.size > 5_000) for (const [k, v] of hits) if (v.every(t => now - t > 3_600_000)) hits.delete(k)
    return true
}

/** Mensaje en primera persona con TODO el pedido, para cuando el bot está apagado y lo atiende una persona leyéndolo en WhatsApp. */
export function humanMessage(a: {
    businessName: string; name: string; service: 'pickup' | 'delivery'; total: number
    lines: { name: string; category: string; price: number; quantity: number; notes: string }[]
    pickupPoint: string | null; address: string | null; reference: string | null; lat: number | null; lng: number | null; payWith: number | null
}): string {
    const money = (n: number) => `$${round2(n).toFixed(Number.isInteger(round2(n)) ? 0 : 2)}`
    const items = a.lines.map(l => `• ${l.quantity}× ${customerItemName(l.name, l.category)} — ${money(l.price * l.quantity)}${l.notes ? `\n   _${l.notes}_` : ''}`)
    const where = a.service === 'pickup'
        ? `Paso a recogerlo${a.pickupPoint ? ` en *${a.pickupPoint}*` : ''}.`
        : [`Lo quiero *a domicilio*:`, a.address || 'Ubicación marcada en el mapa', a.reference ? `Referencia: ${a.reference}` : '',
            a.lat != null && a.lng != null ? `Ubicación: ${mapsLink(a.lat, a.lng)}` : '',
            a.payWith ? `Pago con ${money(a.payWith)}` : ''].filter(Boolean).join('\n')
    return [`Hola, quiero hacer un pedido de *${a.businessName}*.`, `A nombre de: *${a.name}*`, '', ...items, '', `*Total: ${money(a.total)}*`, '', where].join('\n')
}

const newCode = () => Array.from({ length: 6 }, () => WEB_CODE_ALPHABET[randomInt(WEB_CODE_ALPHABET.length)]).join('')

export async function createWebOrder(input: WebOrderInput, ip: string): Promise<WebOrderResult> {
    if (!input || typeof input !== 'object') return fail('Pedido inválido.')
    if (input.website) return fail('Pedido inválido.') // campo trampa: un robot lo llenó
    if (!allowed(ip)) return fail('Has mandado muchos pedidos seguidos. Intenta de nuevo en un rato.', 429)

    const ctx = await loadPublicMenu(input.slug)
    if (!ctx) return fail('Este menú no está disponible.', 404)
    const { menu } = ctx
    if (menu.hours && !menu.hours.open) return fail(`Por ahora no recibimos pedidos. ${menu.hours.label}.`, 409)
    if (!menu.whatsapp) return fail('El negocio todavía no tiene WhatsApp vinculado.', 503)

    const service = input.service === 'delivery' ? 'delivery' : input.service === 'pickup' ? 'pickup' : null
    if (!service) return fail('Elige si pasas a recoger o lo quieres a domicilio.')
    if (service === 'delivery' && !menu.delivery) return fail('Por ahora no tenemos servicio a domicilio.')
    if (service === 'pickup' && !menu.pickup) return fail('Por ahora solo mandamos a domicilio.')

    const name = clean(input.name, 30).replace(/[^\p{L}\s.'-]/gu, '').trim()
    if (name.length < 2) return fail('Escribe tu nombre para anotar el pedido.')

    // ── Productos y extras: los precios salen de la base ──
    const products = new Map(menu.categories.flatMap(c => c.products.map(p => [p.id, { p, cat: c }] as const)))
    if (!Array.isArray(input.items) || input.items.length === 0) return fail('Tu pedido está vacío.')
    if (input.items.length > MAX_LINES) return fail('Son demasiados productos distintos; para pedidos grandes escríbenos directo por WhatsApp.')
    const lines: { product_id: string; name: string; category: string; price: number; quantity: number; notes: string }[] = []
    for (const it of input.items) {
        const found = products.get(String(it?.productId))
        const qty = Math.floor(Number(it?.quantity))
        if (!found || !Number.isFinite(qty) || qty < 1 || qty > MAX_QTY) return fail('Hay un producto que ya no está disponible. Revisa tu pedido.')
        const extras = [...new Set(Array.isArray(it.extraIds) ? it.extraIds.map(String) : [])].slice(0, 12)
            .map(id => found.cat.extras.find(e => e.id === id))
        if (extras.some(e => !e)) return fail('Hay un extra que ya no está disponible. Revisa tu pedido.')
        const ex = extras as NonNullable<typeof extras[number]>[]
        const note = clean(it.note, 120)
        const notes = [ex.length ? `Extras: ${ex.map(e => e.name).join(', ')}` : '', note].filter(Boolean).join(' · ')
        lines.push({
            product_id: found.p.id, name: found.p.name, category: found.cat.name, quantity: qty, notes,
            price: round2(found.p.price + ex.reduce((s, e) => s + e.price, 0)),
        })
    }
    const total = round2(lines.reduce((s, l) => s + l.price * l.quantity, 0))
    if (total <= 0) return fail('Tu pedido está vacío.')

    // ── Servicio ──
    let pickupBranchId: string | null = null
    let pickupPoint: string | null = null
    let pickupInfo: string | null = null
    let address: string | null = null
    let reference: string | null = null
    let lat: number | null = null
    let lng: number | null = null
    let payWith: number | null = null
    if (service === 'pickup') {
        if (menu.places.length > 0) {
            const place = ctx.placeBranch.get(String(input.placeId))
            if (!place) return fail('Elige dónde vas a recoger tu pedido.')
            pickupBranchId = place.branchId; pickupPoint = place.name; pickupInfo = place.info || null
        }
    } else {
        address = clean(input.address, 200) || null
        reference = clean(input.reference, 160) || null
        const la = Number(input.lat), lo = Number(input.lng)
        if (input.lat != null && input.lng != null && Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) {
            lat = Math.round(la * 1e6) / 1e6; lng = Math.round(lo * 1e6) / 1e6
        }
        if ((!address || address.length < 5) && lat == null) return fail('Escribe tu dirección o marca tu ubicación en el mapa.')
        const pay = Number(input.payWith)
        if (input.payWith != null && Number.isFinite(pay) && pay > 0) {
            if (pay < total) return fail(`Con cuánto pagas debe ser al menos el total ($${total}).`)
            if (pay > 20_000) return fail('Revisa con cuánto vas a pagar.')
            payWith = round2(pay)
        }
    }

    const db = createAdminClient()
    for (let attempt = 0; attempt < 5; attempt++) {
        const code = newCode()
        const { error } = await db.from('web_orders').insert({
            code, business_id: ctx.businessId, service_type: service,
            pickup_branch_id: pickupBranchId, pickup_point: pickupPoint, pickup_info: pickupInfo,
            customer_name: name, address, reference, location_lat: lat, location_lng: lng, pay_with: payWith,
            items: lines, total,
        })
        if (!error) {
            // Con el bot activo basta el código (el bot arma todo). Sin bot, el mensaje lleva el pedido completo para leerlo en WhatsApp.
            const text = encodeURIComponent(ctx.settings.enabled
                ? webCodeMessage(code, menu.businessName)
                : humanMessage({ businessName: menu.businessName, name, service, total, lines, pickupPoint, address, reference, lat, lng, payWith }))
            return { ok: true, code, total, whatsappUrl: `https://wa.me/${menu.whatsapp}?text=${text}` }
        }
        if (error.code !== '23505') { console.error('[web-menu] no pude guardar el pedido:', error.message); return fail('No se pudo guardar tu pedido. Intenta de nuevo.', 500) }
    }
    return fail('No se pudo guardar tu pedido. Intenta de nuevo.', 500)
}
