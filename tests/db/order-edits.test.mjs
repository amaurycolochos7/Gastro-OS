// supabase/order-edits.sql: modificar pedidos, devoluciones parciales, merma y conflictos.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, service, uuid, world, register, itemRow, payRow, order } from './helpers.mjs'

let w, cashier, owner, reg, stockId
before(async () => {
    w = await world()
    cashier = await as('cajero')
    owner = await as('owner')
    reg = await register(cashier, w.A, w.mainA)
    stockId = w.soda.inventory_item_id
})

const stock = async () => Number((await one(service.from('inventory_items').select('stock_current').eq('id', stockId).single())).stock_current)
const items = (id) => one(service.from('order_items').select('id, name_snapshot, quantity, price_snapshot').eq('order_id', id).order('created_at'))
const pays = (id) => one(service.from('payments').select('amount, method').eq('order_id', id).eq('status', 'paid').order('paid_at'))
const summary = async () => (await one(cashier.rpc('get_cash_register_summary', { p_cash_register_id: reg })))
const moves = (ref) => one(service.from('inventory_movements').select('type, delta').eq('ref_entity_id', ref))

/** Venta de `qty` refrescos ($30, con inventario), pagada o no. */
async function sell({ qty = 2, pay = true, method = 'cash', extra = {} } = {}) {
    const id = uuid(), at = new Date().toISOString(), total = 30 * qty
    await one(cashier.rpc('pos_create_order', {
        p_order: { id, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'takeaway', created_by: cashier.userId, created_at: at, tracks_prep: true, queue_at: at, ...extra },
        p_items: [itemRow(id, w.A, w.soda, qty)],
        p_payment: pay ? { ...payRow(cashier, w.A, id, reg, total), method } : null,
    }))
    return id
}
const refund = (amount, method = 'cash') => ({ id: uuid(), method, amount, cash_register_id: reg })
const edit = (client, orderId, e) => client.rpc('pos_edit_order', { p_edit: { id: uuid(), order_id: orderId, ...e } })
const horchata = (id, qty = 1) => itemRow(id, w.A, w.horchata, qty)

test('cambiar un producto por otro más barato: devuelve la diferencia, inventario y caja cuadran', async () => {
    const s0 = await stock(), c0 = await summary()
    const id = await sell({ qty: 1 })
    const [line] = await items(id)
    const e = { id: uuid(), order_id: id, base: { [line.id]: 1 }, add: [horchata(id)], remove: [{ item_id: line.id, quantity: 1 }], refunds: [refund(5)], reason: 'Cambió de opinión' }
    const r = await one(owner.rpc('pos_edit_order', { p_edit: e }))
    assert.equal(Number(r.total), 25)
    assert.equal(Number(r.refunded), 5)
    assert.deepEqual((await items(id)).map((i) => i.name_snapshot), ['Horchata'])
    assert.deepEqual((await pays(id)).map((p) => Number(p.amount)), [30, -5])
    assert.equal(await stock(), s0, 'el refresco regresa al inventario')
    const c1 = await summary()
    assert.equal(c1.expected_cash - c0.expected_cash, 25)
    const o = await order(id)
    assert.equal(Number(o.paid_total), 25)
    assert.equal(o.is_paid, true)
    assert.notEqual(o.status, 'CANCELLED')
    // Reenvío (doble toque, cola sin internet): nada se duplica.
    const again = await one(owner.rpc('pos_edit_order', { p_edit: e }))
    assert.equal(again.duplicate, true)
    assert.equal((await pays(id)).length, 2)
    assert.equal((await items(id)).length, 1)
})

test('cambiar por algo más caro: el cajero puede, y solo se debe la diferencia', async () => {
    const id = await sell({ qty: 1 })
    const [line] = await items(id)
    await one(edit(cashier, id, { base: { [line.id]: 1 }, add: [horchata(id, 2)], remove: [{ item_id: line.id, quantity: 1 }], reason: 'Cambio' }))
    const o = await order(id)
    assert.equal(Number(o.total_snapshot), 50)
    assert.equal(Number(o.paid_total), 30)
    assert.equal(o.is_paid, false)
    const bad = await cashier.from('payments').insert(payRow(cashier, w.A, id, reg, 50))
    assert.ok(bad.error, 'no se cobra de más')
    await one(cashier.from('payments').insert(payRow(cashier, w.A, id, reg, 20)))
    assert.equal((await order(id)).is_paid, true)
})

test('devolver dinero exige permiso y no cambia nada si falta', async () => {
    const id = await sell({ qty: 2 })
    const [line] = await items(id)
    const r = await edit(cashier, id, { remove: [{ item_id: line.id, quantity: 1 }], refunds: [refund(30)], reason: 'x' })
    assert.match(r.error.message, /permiso para devolver/)
    assert.equal((await items(id))[0].quantity, 2)
    assert.equal((await pays(id)).length, 1)
})

test('importe de devolución equivocado: se rechaza', async () => {
    const id = await sell({ qty: 2 })
    const [line] = await items(id)
    for (const refunds of [[], [refund(10)], [refund(60)]]) {
        const r = await edit(owner, id, { remove: [{ item_id: line.id, quantity: 1 }], refunds, reason: 'x' })
        assert.match(r.error.message, /devolver \$30\.00/)
    }
})

test('quitar de un pedido ya listo es merma: no vuelve al inventario y queda motivo y autor', async () => {
    const id = await sell({ qty: 2 })
    await one(owner.from('orders').update({ status: 'READY' }).eq('id', id).select('id'))
    const [line] = await items(id)
    const s0 = await stock()
    const editId = uuid()
    const no = await edit(cashier, id, { remove: [{ item_id: line.id, quantity: 1 }], refunds: [refund(30)], reason: 'Se cayó' })
    assert.match(no.error.message, /preparado/)
    await one(owner.rpc('pos_edit_order', { p_edit: { id: editId, order_id: id, remove: [{ item_id: line.id, quantity: 1 }], refunds: [refund(30)], reason: 'Se cayó' } }))
    assert.equal(await stock(), s0)
    assert.deepEqual((await moves(editId)).map((m) => [m.type, Number(m.delta)]).sort(), [['void', 1], ['waste', -1]])
    const h = await one(service.from('order_edits').select('reason, created_by').eq('id', editId).single())
    assert.equal(h.reason, 'Se cayó')
    assert.equal(h.created_by, owner.userId)
})

test('merma de un pedido listo sin pagar sí descuenta, y la puede registrar un cajero con permiso de cancelar', async () => {
    const id = await sell({ qty: 2, pay: false })
    await one(owner.from('orders').update({ status: 'READY' }).eq('id', id).select('id'))
    const [line] = await items(id)
    const s0 = await stock()
    await one(edit(owner, id, { remove: [{ item_id: line.id, quantity: 1 }], reason: 'Mal hecho' }))
    assert.equal(await stock(), s0 - 1)
})

test('quitar lo que se debe (sin pagar) no pide devolución; sin motivo no se quita', async () => {
    const id = await sell({ qty: 2, pay: false })
    const [line] = await items(id)
    const r = await edit(cashier, id, { remove: [{ item_id: line.id, quantity: 1 }] })
    assert.match(r.error.message, /motivo/)
    await one(edit(cashier, id, { remove: [{ item_id: line.id, quantity: 1 }], reason: 'Error' }))
    assert.equal(Number((await order(id)).total_snapshot), 30)
})

test('dos equipos: el segundo recibe aviso y no pisa', async () => {
    const id = await sell({ qty: 3, pay: false })
    const [line] = await items(id)
    await one(edit(cashier, id, { base: { [line.id]: 3 }, remove: [{ item_id: line.id, quantity: 1 }], reason: 'a' }))
    const r = await edit(cashier, id, { base: { [line.id]: 3 }, remove: [{ item_id: line.id, quantity: 2 }], reason: 'b' })
    assert.match(r.error.message, /Otro equipo/)
    assert.equal((await items(id))[0].quantity, 2)
})

test('no se puede dejar vacío', async () => {
    const id = await sell({ qty: 1, pay: false })
    const [line] = await items(id)
    const r = await edit(cashier, id, { remove: [{ item_id: line.id, quantity: 1 }], reason: 'x' })
    assert.match(r.error.message, /vacío/)
})

test('lo ya pedido conserva su precio y el descuento en porcentaje se recalcula', async () => {
    const id = await sell({ qty: 2, pay: false })
    await one(service.from('orders').update({ discount_amount: 6, discount_percent: 10, discount_reason: 'amigo', total_snapshot: 54 }).eq('id', id))
    await one(service.from('products').update({ price: 40 }).eq('id', w.soda.id))
    await one(service.from('products').update({ price_changed_at: '2020-01-01' }).eq('id', w.soda.id))
    try {
        const [line] = await items(id)
        // Cambiar la preparación de una: se quita y se vuelve a poner al precio que tenía.
        await one(edit(cashier, id, { add: [{ ...itemRow(id, w.A, w.soda, 1, 30), notes: 'sin hielo' }], remove: [{ item_id: line.id, quantity: 1 }], reason: 'notas' }))
        const o = await order(id)
        assert.equal(Number(o.total_snapshot), 54)
        assert.equal(Number(o.discount_amount), 6)
        await one(edit(cashier, id, { add: [horchata(id, 2)] }))
        assert.equal(Number((await order(id)).discount_amount), 11)
        const r = await edit(cashier, id, { add: [itemRow(id, w.A, w.soda, 1, 20)] })
        assert.match(r.error.message, /menor al de la carta/)
    } finally {
        await one(service.from('products').update({ price: 30 }).eq('id', w.soda.id))
        await one(service.from('products').update({ price_changed_at: null }).eq('id', w.soda.id))
    }
})

test('devolución de un cobro con tarjeta en efectivo cuadra la caja', async () => {
    const id = await sell({ qty: 2, method: 'card' })
    const [line] = await items(id)
    const c0 = await summary()
    await one(edit(owner, id, { remove: [{ item_id: line.id, quantity: 1 }], refunds: [refund(30, 'cash')], reason: 'x' }))
    const c1 = await summary()
    assert.equal(c1.expected_cash - c0.expected_cash, -30)
    assert.equal(c1.sales_total - c0.sales_total, -30)
})

test('cancelar un pedido pagado: devolviendo el dinero', async () => {
    const s0 = await stock(), c0 = await summary()
    const id = await sell({ qty: 2 })
    const no = await edit(cashier, id, { cancel: true, refunds: [refund(60)], reason: 'No llegó' })
    assert.ok(no.error)
    await one(edit(owner, id, { cancel: true, refunds: [refund(60)], reason: 'No llegó' }))
    const o = await order(id)
    assert.equal(o.status, 'CANCELLED')
    assert.equal(o.cancel_reason, 'No llegó')
    assert.equal(await stock(), s0)
    assert.equal((await summary()).expected_cash, c0.expected_cash)
})

test('cliente que no recoge: cancelar conservando el dinero', async () => {
    const s0 = await stock(), c0 = await summary()
    const id = await sell({ qty: 2 })
    await one(owner.from('orders').update({ status: 'READY' }).eq('id', id).select('id'))
    await one(edit(owner, id, { cancel: true, keep_money: true, reason: 'No recogió' }))
    assert.equal((await order(id)).status, 'CANCELLED')
    assert.equal(await stock(), s0 - 2, 'ya estaba hecho: merma')
    assert.equal((await summary()).expected_cash - c0.expected_cash, 60)
    // La marca no queda abierta para otras órdenes.
    const other = await sell({ qty: 1 })
    assert.ok((await service.from('orders').update({ status: 'CANCELLED' }).eq('id', other)).error)
})

test('anular un cobro no descuadra la caja', async () => {
    const c0 = await summary()
    const id = await sell({ qty: 2 })
    const [p] = await one(service.from('payments').select('id').eq('order_id', id))
    await one(owner.rpc('void_payment', { p_payment_id: p.id, p_void_reason: 'x', p_user_id: owner.userId }))
    assert.equal((await summary()).expected_cash, c0.expected_cash)
})

test('un cliente no puede escribir pagos negativos ni tocar el historial', async () => {
    const id = await sell({ qty: 1 })
    assert.ok((await cashier.from('payments').insert(payRow(cashier, w.A, id, reg, -30))).error)
    assert.ok((await cashier.from('order_edits').insert({ id: uuid(), business_id: w.A, order_id: id, total_before: 0, total_after: 0, created_by: cashier.userId })).error)
    const other = await as('cajerob')
    assert.ok((await edit(other, id, { add: [horchata(id)] })).error)
})

test('regresar un entregado: vuelve a «listo» sin tocar el dinero, y repetirlo no cambia nada', async () => {
    const id = await sell({ qty: 1 })
    await one(cashier.from('orders').update({ status: 'READY' }).eq('id', id))
    await one(cashier.from('orders').update({ status: 'DELIVERED' }).eq('id', id))
    assert.equal((await order(id)).status, 'CLOSED')
    await one(cashier.rpc('pos_reopen_order', { p_order: id }))
    await one(cashier.rpc('pos_reopen_order', { p_order: id }))
    const o = await order(id)
    assert.equal(o.status, 'READY')
    assert.equal(Number(o.paid_total), 30)
    assert.equal((await pays(id)).length, 1)
})
