import { test } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, service, world } from './helpers.mjs'

const call = (c, w) => one(c.rpc('change_business_plan', { p_business_id: w.A, p_plan_slug: 'pro', p_notes: 'prueba' }))

test('planes: el dueño no puede cambiarse de plan sin pagar; el administrador de plataforma sí', async () => {
    const w = await world()
    const before = await one(service.from('subscriptions').select('plan_code_snapshot, price_snapshot').eq('business_id', w.A).single())
    for (const who of ['owner', 'admin', 'cajero']) {
        const r = await call(await as(who), w)
        assert.equal(r.success, false, who)
    }
    assert.deepEqual(await one(service.from('subscriptions').select('plan_code_snapshot, price_snapshot').eq('business_id', w.A).single()), before)
    const slug = (await one(service.from('plans').select('slug').eq('active', true).limit(1)))[0].slug
    const r = await one((await as('plataforma')).rpc('change_business_plan', { p_business_id: w.A, p_plan_slug: slug }))
    assert.equal(r.success, true, r.message)
})

test('límite de intentos: persiste en la base y no lo puede leer ni llamar la app', async () => {
    const key = `prueba-${Date.now()}`
    for (let i = 0; i < 3; i++) await one(service.rpc('rate_limit', { p_keys: [key], p_window_seconds: 600, p_add: true }))
    assert.equal(await one(service.rpc('rate_limit', { p_keys: [key], p_window_seconds: 600, p_add: false })), 3)
    const owner = await as('owner')
    assert.ok((await owner.rpc('rate_limit', { p_keys: [key], p_window_seconds: 600, p_add: false })).error)
    assert.ok((await owner.from('rate_limit_hits').select('key')).error)
})

test('concurrencia: no se agregan productos ni se cobra una orden que otro dispositivo canceló', async () => {
    const w = await world()
    const owner = await as('owner'), cashier = await as('cajero')
    const h = await import('./helpers.mjs')
    const register = await h.register(cashier, w.A, w.mainA)
    const id = await h.makeOrder(cashier, w.A, w.mainA, [w.horchata])
    const oid = typeof id === 'string' ? id : id.id
    await one(owner.from('orders').update({ status: 'CANCELLED', cancel_reason: 'prueba' }).eq('id', oid).select())
    assert.ok((await cashier.from('order_items').insert(h.itemRow(oid, w.A, w.horchata))).error)
    const pay = await cashier.from('payments').insert({ id: h.uuid(), order_id: oid, business_id: w.A, cash_register_id: register.id ?? register, amount: 25, method: 'cash', status: 'paid', paid_at: new Date().toISOString(), created_by: cashier.userId })
    assert.ok(pay.error)
})
