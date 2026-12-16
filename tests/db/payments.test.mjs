// Reembolso de un turno ya cerrado, y dos sucursales/negocios con folios independientes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, service, uuid, world, register, makeOrder, itemRow, payRow, order } from './helpers.mjs'

test('app anterior: el cobro puede llegar antes que los productos, pero no dos cobros completos después', async () => {
    const w = await world()
    const c = await as('cajero2')
    const reg = await register(c, w.A, w.northA)
    const id = uuid()
    const folio = await one(c.rpc('get_next_folio', { p_business_id: w.A }))
    await one(c.from('orders').insert({ id, folio, business_id: w.A, branch_id: w.northA, status: 'READY', service_type: 'dine_in', subtotal_snapshot: 25, total_snapshot: 25, created_by: c.userId }))
    const stock = async () => Number((await one(service.from('inventory_items').select('stock_current').eq('id', w.soda.inventory_item_id).single())).stock_current)
    const before = await stock()
    await one(c.from('payments').insert(payRow(c, w.A, id, reg, 25)))
    await one(c.from('order_items').insert(itemRow(id, w.A, w.soda, 1, 30)))
    const o = await order(id)
    assert.equal(Number(o.total_snapshot), 30)
    assert.equal(before - await stock(), 1, 'no descontó inventario')
    assert.ok((await c.from('payments').insert(payRow(c, w.A, id, reg, 30))).error)
})

test('reembolso: solo con el turno cerrado; cancela la orden y repone inventario', async () => {
    const w = await world()
    const c = await as('cajero2'), owner = await as('owner')
    const reg = await register(c, w.A, w.northA)
    const stock = async () => Number((await one(service.from('inventory_items').select('stock_current').eq('id', w.soda.inventory_item_id).single())).stock_current)
    const before = await stock()
    const o = await makeOrder(c, w.A, w.northA, [w.soda])
    const pay = payRow(c, w.A, o.id, reg, 30)
    await one(c.from('payments').insert(pay))
    const early = await owner.rpc('refund_payment', { p_payment_id: pay.id, p_refund_reason: 'x', p_user_id: owner.userId })
    assert.ok(early.error, 'reembolsó con el turno abierto')
    const summary = await one(c.rpc('get_cash_register_summary', { p_cash_register_id: reg }))
    await one(c.rpc('close_cash_register', { p_cash_register_id: reg, p_counted_cash: summary.expected_cash, p_keep_float_amount: 0 }))
    await one(owner.rpc('refund_payment', { p_payment_id: pay.id, p_refund_reason: 'devolución', p_user_id: owner.userId }))
    assert.equal((await order(o.id)).status, 'CANCELLED')
    assert.equal(Number((await order(o.id)).paid_total), 0)
    assert.equal(await stock(), before)
})

test('las escrituras legítimas siguen funcionando: inventario, catálogo y pedido del servidor (WhatsApp)', async () => {
    const w = await world()
    const owner = await as('owner'), inv = await as('inventario'), admin = await as('admin')
    for (const who of [owner, inv]) {
        const r = await one(who.rpc('apply_inventory_movement', { p_item_id: w.soda.inventory_item_id, p_business_id: w.A, p_type: 'purchase', p_delta: 1, p_reason: 'prueba', p_actor_user_id: who.userId }))
        assert.equal(r.success, true)
    }
    assert.equal((await one(admin.from('products').update({ price: 30 }).eq('id', w.soda.id).select())).length, 1)
    // Como /api/whatsapp/orders y el bot: con la llave del servidor.
    const id = uuid()
    const folio = await one(service.rpc('get_next_folio', { p_business_id: w.A }))
    await one(service.from('orders').insert({ id, folio, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'takeaway', subtotal_snapshot: 25, total_snapshot: 25, created_by: owner.userId, source: 'whatsapp' }))
    await one(service.from('order_items').insert(itemRow(id, w.A, w.horchata)))
    const o = await order(id)
    assert.equal(o.status, 'OPEN')
    assert.equal(Number(o.total_snapshot), 25)
})
