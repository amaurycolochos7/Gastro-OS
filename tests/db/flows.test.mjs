import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, service, uuid, world, register, makeOrder, itemRow, payRow, order } from './helpers.mjs'

let w, c, reg
before(async () => { w = await world(); c = await as('cajero'); reg = await register(c, w.A, w.mainA) })

const stock = async (id) => Number((await one(service.from('inventory_items').select('stock_current').eq('id', id).single())).stock_current)
const payAsPos = async (o, amount = o.total) => {
    await one(c.from('payments').insert(payRow(c, w.A, o.id, reg, amount)))
    await one(c.from('orders').update({ status: 'PAID' }).eq('id', o.id))
}
const KITCHEN = ['OPEN', 'IN_PREP', 'READY']

test('F1 una cuenta entregada sin cobrar se sigue pudiendo cobrar', async () => {
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    const k = await as('cocina')
    for (const status of ['IN_PREP', 'READY', 'DELIVERED']) await k.from('orders').update({ status }).eq('id', o.id)
    const row = await order(o.id)
    assert.equal(row.status, 'DELIVERED')
    assert.equal(row.is_paid, false, 'la base no distingue entregada sin cobrar')
})

test('F2 cobrar antes de preparar no la quita de cocina', async () => {
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    await payAsPos(o)
    const row = await order(o.id)
    assert.ok(KITCHEN.includes(row.status), `quedó ${row.status}`)
    assert.equal(row.is_paid, true)
})

test('F2 sin cocina, cobrar deja la cuenta como Pagada', async () => {
    const m = await as('mostrador')
    const r = await register(m, w.B, w.mainB)
    const o = await makeOrder(m, w.B, w.mainB, [w.sodaB])
    await one(m.from('payments').insert(payRow(m, w.B, o.id, r, o.total)))
    await one(m.from('orders').update({ status: 'PAID' }).eq('id', o.id))
    assert.equal((await order(o.id)).status, 'PAID')
})

test('agregar productos a una comanda lista la regresa a cocina', async () => {
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    const k = await as('cocina')
    for (const status of ['IN_PREP', 'READY']) await one(k.from('orders').update({ status }).eq('id', o.id))
    await one(c.from('order_items').insert(itemRow(o.id, w.A, w.soda)))
    const row = await order(o.id)
    assert.equal(row.status, 'OPEN')
    assert.ok(row.items_added_at, 'sin marca de productos nuevos')
    assert.equal(Number(row.total_snapshot), 55)
})

test('F5 lo agregado después del primer pago también descuenta inventario', async () => {
    const before = await stock(w.soda.inventory_item_id)
    const o = await makeOrder(c, w.A, w.mainA, [w.soda])
    await payAsPos(o)
    await one(c.from('order_items').insert(itemRow(o.id, w.A, w.soda, 2)))
    await one(c.from('payments').insert(payRow(c, w.A, o.id, reg, 60)))
    assert.equal(before - await stock(w.soda.inventory_item_id), 3)
})

test('F5 dos renglones del mismo producto descuentan los dos', async () => {
    const before = await stock(w.soda.inventory_item_id)
    const o = await makeOrder(c, w.A, w.mainA, [w.soda, w.soda])
    await payAsPos(o)
    assert.equal(before - await stock(w.soda.inventory_item_id), 2)
})

test('F6 anular un pago no cancela la orden si hay otros, y anular todos repone inventario', async () => {
    const before = await stock(w.soda.inventory_item_id)
    const o = await makeOrder(c, w.A, w.mainA, [w.soda, w.horchata])
    const p1 = payRow(c, w.A, o.id, reg, 30), p2 = payRow(c, w.A, o.id, reg, 25)
    await one(c.from('payments').insert(p1))
    await one(c.from('payments').insert(p2))
    const owner = await as('owner')
    await one(owner.rpc('void_payment', { p_payment_id: p2.id, p_void_reason: 'prueba', p_user_id: owner.userId }))
    assert.notEqual((await order(o.id)).status, 'CANCELLED')
    assert.equal(before - await stock(w.soda.inventory_item_id), 1)
    await one(owner.rpc('void_payment', { p_payment_id: p1.id, p_void_reason: 'prueba', p_user_id: owner.userId }))
    assert.equal((await order(o.id)).status, 'CANCELLED')
    assert.equal(await stock(w.soda.inventory_item_id), before)
})

const createArgs = (id, price, amount) => ({
    p_order: { id, business_id: w.A, branch_id: w.mainA, status: 'IN_PREP', service_type: 'takeaway', subtotal_snapshot: price, discount_amount: 0, total_snapshot: price, created_by: c.userId, created_at: new Date().toISOString() },
    p_items: [itemRow(id, w.A, w.horchata, 1, price)],
    p_payment: amount == null ? null : payRow(c, w.A, id, reg, amount),
})

test('F8 la venta se guarda entera o no se guarda', async () => {
    const id = uuid()
    const { error } = await c.rpc('pos_create_order', createArgs(id, 25, 999))
    assert.ok(error)
    assert.equal((await one(service.from('orders').select('id').eq('id', id))).length, 0, 'quedó una orden a medias')
})

test('F8 reenviar la misma venta no duplica', async () => {
    const id = uuid(), args = createArgs(id, 25, 25)
    const a = await one(c.rpc('pos_create_order', args))
    const b = await one(c.rpc('pos_create_order', args))
    assert.equal(a, b)
    assert.equal((await one(service.from('payments').select('id').eq('order_id', id))).length, 1)
    assert.equal((await one(service.from('order_items').select('id').eq('order_id', id))).length, 1)
})

test('F9 una orden cancelada no revive', async () => {
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    const owner = await as('owner')
    await one(owner.rpc('cancel_order', { p_order_id: o.id, p_cancel_reason: 'prueba', p_user_id: owner.userId }))
    const k = await as('cocina')
    await k.from('orders').update({ status: 'READY' }).eq('id', o.id)
    assert.equal((await order(o.id)).status, 'CANCELLED')
})

test('caja: corte con diferencia exige nota y cuadra con las ventas', async () => {
    const m = await as('admin')
    const r = await register(m, w.A, w.mainA)
    const o = await makeOrder(m, w.A, w.mainA, [w.soda])
    await one(m.from('payments').insert(payRow(m, w.A, o.id, r, 30)))
    const bad = await m.rpc('close_cash_register', { p_cash_register_id: r, p_counted_cash: 0, p_keep_float_amount: 0 })
    assert.ok(bad.error, 'cerró con diferencia sin nota')
    const sum = await one(m.rpc('close_cash_register', { p_cash_register_id: r, p_counted_cash: 530, p_keep_float_amount: 100 }))
    assert.equal(Number(sum.expected_cash), 530)
    assert.equal(Number(sum.difference), 0)
    await assert.rejects(async () => { await one(m.from('payments').insert(payRow(m, w.A, o.id, r, 1))) })
})
