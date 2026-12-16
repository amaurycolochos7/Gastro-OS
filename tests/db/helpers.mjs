// Ayudas para las pruebas contra la base LOCAL (nunca otra).
import { createClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { readEnv, psql } from '../../docker/local/env.mjs'

export const env = readEnv()
export const URL = 'http://127.0.0.1:56321'
export const uuid = randomUUID
export { psql }
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
export const service = createClient(URL, env.SERVICE_ROLE_KEY, opts)
export const anon = createClient(URL, env.ANON_KEY, opts)

const cache = new Map()
export async function as(name) {
    if (!cache.has(name)) {
        const c = createClient(URL, env.ANON_KEY, opts)
        const { data, error } = await c.auth.signInWithPassword({ email: `${name}@demo.test`, password: 'Demo1234!' })
        assert.ifError(error)
        c.userId = data.user.id
        cache.set(name, c)
    }
    return cache.get(name)
}
export async function one(q) {
    const { data, error } = await q
    assert.ifError(error)
    return data
}
/** La escritura no debe surtir efecto: error o cero filas. */
export async function denied(query, what) {
    const { data, error } = await query
    assert.ok(error || !data || data.length === 0, `Se permitió: ${what}`)
    return error
}

export async function world() {
    const biz = async (name) => (await one(service.from('businesses').select('id').eq('name', name).single())).id
    const A = await biz('Demo Restaurante A')
    const B = await biz('Demo Mostrador B')
    const branches = await one(service.from('branches').select('id, business_id, is_default'))
    const mainA = branches.find((b) => b.business_id === A && b.is_default).id
    const northA = branches.find((b) => b.business_id === A && !b.is_default).id
    const mainB = branches.find((b) => b.business_id === B).id
    const prods = await one(service.from('products').select('id, name, price, business_id, inventory_item_id'))
    const p = (b, name) => prods.find((x) => x.business_id === b && x.name === name)
    return { A, B, mainA, northA, mainB, soda: p(A, 'Refresco'), horchata: p(A, 'Horchata'), sodaB: p(B, 'Refresco') }
}

/** Turno abierto del usuario (lo abre si no lo tiene). */
export async function register(client, businessId, branchId) {
    const open = await one(client.from('cash_registers').select('id').eq('business_id', businessId).eq('opened_by', client.userId).eq('status', 'open').maybeSingle())
    if (open) return open.id
    const id = uuid()
    await one(client.from('cash_registers').insert({ id, business_id: businessId, branch_id: branchId, opened_by: client.userId, opening_amount: 500, status: 'open' }))
    return id
}

export const itemRow = (orderId, businessId, product, quantity = 1, price = product.price) => ({
    id: uuid(), order_id: orderId, business_id: businessId, product_id: product.id, name_snapshot: product.name, price_snapshot: price, quantity, notes: null,
})

/** Orden creada como la creaba el cliente: escrituras sueltas. */
export async function makeOrder(client, businessId, branchId, products, { status = 'OPEN', discount = 0 } = {}) {
    const id = uuid()
    const folio = await one(client.rpc('get_next_folio', { p_business_id: businessId }))
    const total = products.reduce((s, p) => s + Number(p.price), 0) - discount
    await one(client.from('orders').insert({ id, folio, business_id: businessId, branch_id: branchId, status, service_type: 'dine_in', subtotal_snapshot: total + discount, discount_amount: discount, total_snapshot: total, created_by: client.userId }))
    await one(client.from('order_items').insert(products.map((p) => itemRow(id, businessId, p))))
    return { id, folio, total }
}
export const payRow = (client, businessId, orderId, registerId, amount) => ({
    id: uuid(), order_id: orderId, business_id: businessId, cash_register_id: registerId, amount, method: 'cash', status: 'paid', paid_at: new Date().toISOString(), created_by: client.userId,
})
export const order = (id) => one(service.from('orders').select('*').eq('id', id).single())
