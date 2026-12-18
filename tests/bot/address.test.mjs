// El bot con la dirección guardada: servicio real + base LOCAL. La IA y el envío de WhatsApp son de mentira
// (no sale ningún mensaje). Con la base recién sembrada:
//   node --experimental-transform-types --import ./scripts/design-system/unit/register.mjs --test tests/bot/address.test.mjs
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, service, world, env, URL as API, psql } from '../db/helpers.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = API
process.env.SUPABASE_SERVICE_ROLE_KEY = env.SERVICE_ROLE_KEY
process.env.OPENAI_API_KEY = 'falsa'
process.env.WHATSAPP_BOT_URL = 'http://bot.invalid'
process.env.WHATSAPP_BOT_API_KEY = 'falsa'

const sent = []
let script = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
    const u = String(url)
    if (u.startsWith(API)) return realFetch(url, init)
    if (u.startsWith('https://api.openai.com/')) {
        const next = script.shift()
        assert.ok(next, 'la IA se llamó más veces de lo previsto')
        return Response.json({ choices: [{ message: { content: JSON.stringify(next) } }], usage: { total_tokens: 1 } })
    }
    if (u.startsWith('http://bot.invalid')) {
        const body = init?.body ? JSON.parse(init.body) : {}
        const text = body.message ?? body.text ?? body.body
        if (text && !/typing/.test(u)) sent.push(text)
        return Response.json({ ok: true, success: true, id: 'x' })
    }
    throw new Error(`petición externa bloqueada: ${u}`)
}

const { acceptInbound, PACE_MS } = await import('../../src/lib/whatsapp/chatbot/service.ts')
const { loadMenu } = await import('../../src/lib/whatsapp/chatbot/menu.ts')
const { deliveryFields } = await import('../../src/lib/whatsapp/chatbot/orders.ts')
const { sessionKeyFor } = await import('../../src/lib/whatsapp/bot.ts')
PACE_MS[0] = 20; PACE_MS[1] = 30

let w, owner, code
before(async () => {
    w = await world(); owner = await as('owner')
    await one(service.from('wa_settings').upsert({ business_id: w.A, enabled: false, bot_enabled: true, bot_delivery: true, bot_pickup: true, bot_ask_change: false, bot_upsell: false, bot_schedule: null }, { onConflict: 'business_id' }))
    const menu = await loadMenu(service, w.A, { offProductIds: [], offCategoryIds: [] })
    code = menu.available.find((p) => p.name === 'Refresco').code
})

const ai = (o = {}) => ({
    intent: o.intent || 'order_update', replies: o.replies || [], show_menu: 'none', menu_category: '',
    order: { changes: o.changes || [], service_type: o.service || 'unknown', customer_name: o.name || '', address: o.address || '', pay_kind: 'unknown', pay_amount: 0 },
    asked_anything_else: false, ingredients: 'unanswered', accepts_proposal: !!o.accepts, ready_to_confirm: false, customer_confirmed: !!o.confirmed,
})
const add = () => [{ action: 'add', code, quantity: 1, notes: '' }]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let seq = 0
async function say(phone, output, body, location) {
    script = [output]
    const from = sent.length
    const r = await acceptInbound({ sessionKey: sessionKeyFor(w.A), from: `52${phone}`, name: '', kind: location ? 'location' : 'text', body: body || '', location: location || null, msgId: `m${seq++}`, timestamp: null })
    assert.equal(r, 'en_cola')
    let last = -1
    for (let i = 0; i < 60; i++) {
        await sleep(500)
        if (sent.length > from && sent.length === last) break
        last = sent.length
    }
    const parts = sent.slice(from)
    console.log(`\n  cliente: ${body || '[ubicación]'}\n  bot: ${parts.join('\n  bot: ')}`)
    return parts.join('\n')
}

async function customer(phone, name, address) {
    const c = await one(owner.rpc('admin_save_customer', { p_business_id: w.A, p_id: null, p_name: name, p_phone: phone }))
    assert.ok(c.ok, JSON.stringify(c))
    const a = await one(owner.rpc('admin_save_customer_address', { p_customer_id: c.id, p_id: null, p_address: address.address, p_reference: address.reference || '', p_map_url: null, p_lat: address.lat ?? null, p_lng: address.lng ?? null, p_primary: true }))
    assert.ok(a.ok, JSON.stringify(a))
    return c.id
}
const request = (phone) => one(service.from('wa_orders').select('*').eq('business_id', w.A).eq('phone', phone).order('created_at', { ascending: false }).limit(1).single())
const addresses = (id) => one(service.from('customer_addresses').select('*').eq('customer_id', id).order('address'))
/** La orden que crea «Aceptar» en el punto de venta (mismos campos que /api/whatsapp/orders). */
async function accept(req) {
    const { address, reference } = deliveryFields(req)
    const folio = await one(owner.rpc('get_next_folio', { p_business_id: w.A }))
    await one(service.from('orders').insert({ business_id: w.A, branch_id: w.mainA, folio, status: 'OPEN', service_type: 'delivery', customer_name: req.customer_name, customer_phone: req.phone, delivery_address: address, delivery_reference: reference, created_by: owner.userId, source: 'whatsapp', subtotal_snapshot: req.total, total_snapshot: req.total }))
    return { address, reference }
}
/** Pide un refresco a domicilio y contesta «sí» al nombre: deja el chat en la pregunta de dirección. */
const askDelivery = (phone) => say(phone, ai({ changes: add(), service: 'delivery' }), 'un refresco a domicilio porfa')

test('confirma la dirección guardada: resumen, confirmación y pedido llevan dirección y referencia', async () => {
    const phone = '5580000001'
    const id = await customer(phone, 'Ana Sol', { address: 'Av. Sur 12, Centro', reference: 'Portón verde', lat: 16.75, lng: -93.11 })
    const q = await askDelivery(phone)
    assert.match(q, /¿Te lo llevamos a \*Av\. Sur 12, Centro\*\?[\s\S]*Referencia: Portón verde/)
    const n = await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    assert.match(n, /a nombre de \*Ana Sol\*/)
    const summary = await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    assert.match(summary, /Av\. Sur 12, Centro[\s\S]*Referencia: Portón verde[\s\S]*Ubicación guardada/)
    const done = await say(phone, ai({ intent: 'confirm', confirmed: true }), 'sí')
    assert.match(done, /Av\. Sur 12, Centro\nReferencia: Portón verde/)
    const req = await request(phone)
    assert.deepEqual([req.address, req.delivery_reference, Number(req.location_lat)], ['Av. Sur 12, Centro', 'Portón verde', 16.75])
    const order = await accept(req)
    assert.equal(order.reference, 'Portón verde · Ubicación del cliente: https://maps.google.com/?q=16.750000,-93.110000')
    const saved = await addresses(id)
    assert.equal(saved.length, 1, 'no duplica la dirección')
    assert.deepEqual([saved[0].reference, saved[0].uses], ['Portón verde', 1])
})

test('da otra dirección: se usa la nueva, sin la referencia vieja; la guardada queda intacta', async () => {
    const phone = '5580000002'
    const id = await customer(phone, 'Beto Luz', { address: 'Calle 1 #1', reference: 'casa azul' })
    await askDelivery(phone)
    await say(phone, ai({ intent: 'delivery_info', address: 'Privada Roble 9, Las Palmas' }), 'no, mándalo a Privada Roble 9, Las Palmas')
    const summary = await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    assert.match(summary, /Privada Roble 9/)
    assert.doesNotMatch(summary, /casa azul|Calle 1 #1/)
    await say(phone, ai({ intent: 'confirm', confirmed: true }), 'sí')
    const req = await request(phone)
    assert.deepEqual([req.address, req.delivery_reference], ['Privada Roble 9, Las Palmas', null])
    await accept(req)
    const saved = await addresses(id)
    assert.deepEqual(saved.map((a) => [a.address, a.reference, a.is_primary]), [['Calle 1 #1', 'casa azul', true], ['Privada Roble 9, Las Palmas', null, false]])
})

test('confirma y después cambia de dirección antes de cerrar: se quitan referencia y mapa guardados', async () => {
    const phone = '5580000003'
    await customer(phone, 'Cata Rey', { address: 'Calle 3 #3', reference: 'tienda', lat: 16.7, lng: -93.1 })
    await askDelivery(phone)
    await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    const summary = await say(phone, ai({ intent: 'delivery_info', address: 'Calle 8 #80' }), 'mejor a Calle 8 #80')
    assert.match(summary, /Calle 8 #80/)
    assert.doesNotMatch(summary, /tienda|Ubicación guardada/)
    await say(phone, ai({ intent: 'confirm', confirmed: true }), 'sí')
    const req = await request(phone)
    assert.deepEqual([req.address, req.delivery_reference, req.location_lat], ['Calle 8 #80', null, null])
})

test('la IA repite la dirección guardada: cuenta como confirmación y conserva la referencia', async () => {
    const phone = '5580000004'
    await customer(phone, 'Dani Paz', { address: 'Calle 4 #4', reference: 'rejas' })
    await askDelivery(phone)
    await say(phone, ai({ intent: 'delivery_info', address: 'Calle 4 #4, rejas', accepts: true }), 'sí, ahí')
    await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    await say(phone, ai({ intent: 'confirm', confirmed: true }), 'sí')
    const req = await request(phone)
    assert.deepEqual([req.address, req.delivery_reference], ['Calle 4 #4', 'rejas'])
})

test('manda su ubicación en vez de confirmar: se usa la nueva', async () => {
    const phone = '5580000005'
    await customer(phone, 'Eli Mar', { address: 'Calle 5 #5', reference: 'vieja' })
    await askDelivery(phone)
    await say(phone, ai({ intent: 'delivery_info' }), '', { lat: 16.8, lng: -93.2, label: '' })
    await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    await say(phone, ai({ intent: 'confirm', confirmed: true }), 'sí')
    const req = await request(phone)
    assert.deepEqual([req.address, req.delivery_reference, Number(req.location_lat)], [null, null, 16.8])
})

test('cliente del que solo hay ubicación GPS: pregunta por el mismo punto del mapa', async () => {
    const phone = '5580000006'
    psql(`insert into customers(business_id,name,phone) values ('${w.A}','Fer Gps','${phone}');
          insert into customer_addresses(customer_id,business_id,address,reference,lat,lng)
          select id,business_id,'Ubicación enviada por el cliente','Ubicación del cliente: https://maps.google.com/?q=16.900000,-93.300000',16.9,-93.3 from customers where phone='${phone}'`)
    const q = await askDelivery(phone)
    assert.match(q, /misma ubicación[\s\S]*q=16\.900000,-93\.300000/)
    await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    await say(phone, ai({ intent: 'anything_else_answer', accepts: true }), 'sí')
    await say(phone, ai({ intent: 'confirm', confirmed: true }), 'sí')
    const req = await request(phone)
    const order = deliveryFields(req)
    assert.deepEqual(order, { address: 'Ubicación enviada por el cliente', reference: 'Ubicación del cliente: https://maps.google.com/?q=16.900000,-93.300000' })
})
