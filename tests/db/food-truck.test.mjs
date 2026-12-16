// supabase/food-truck.sql: número, fila, preparación, cobro recibido y topes de caja.
// Sobre la base recién sembrada: node --test --test-concurrency=1 tests/db/*.test.mjs
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, service, uuid, world, register, itemRow, payRow, order } from './helpers.mjs'

let w, c, reg
before(async () => {
    w = await world()
    c = await as('cajero')
    reg = await register(c, w.A, w.mainA)
})

/** Venta atómica como la del modo food truck. */
function args(id, { total = 30, received = null, method = 'cash', pay = true, extra = {} } = {}) {
    const at = new Date().toISOString()
    return {
        p_order: { id, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'takeaway', subtotal_snapshot: total, total_snapshot: total, created_by: c.userId, created_at: at, tracks_prep: true, queue_at: at, ...extra },
        p_items: [itemRow(id, w.A, w.soda, 1, total)],
        p_payment: pay ? { ...payRow(c, w.A, id, reg, total), method, cash_received: received } : null,
    }
}
const sell = async (opts) => { const id = uuid(); await one(c.rpc('pos_create_order', args(id, opts))); return id }
const paysOf = (id) => one(service.from('payments').select('amount, cash_received, reference, method').eq('order_id', id))

test('guarda recibido sin mezclarlo con la venta, y repetir no duplica', async () => {
    const id = uuid(), a = args(id, { total: 226, received: 300 })
    await one(c.rpc('pos_create_order', a))
    await one(c.rpc('pos_create_order', a))
    const pays = await paysOf(id)
    assert.equal(pays.length, 1)
    assert.equal(Number(pays[0].amount), 226)
    assert.equal(Number(pays[0].cash_received), 300)
    assert.equal((await order(id)).status, 'OPEN', 'pagar no marca listo')
})

test('el número para llamar se asigna una vez y no cambia', async () => {
    const a = await sell({ extra: { call_number: 900 } })
    const b = await sell({ pay: false })
    assert.equal((await order(a)).call_number, 900)
    assert.equal((await order(b)).call_number, 901)
    await c.from('orders').update({ call_number: 5 }).eq('id', a)
    assert.equal((await order(a)).call_number, 900)
})

test('preparar sella las horas; entregar lo pagado cierra una sola vez', async () => {
    const owner = await as('owner')
    const id = await sell({})
    for (const status of ['IN_PREP', 'READY']) await one(owner.from('orders').update({ status }).eq('id', id).select('id'))
    let o = await order(id)
    assert.ok(o.prep_started_at && o.ready_at)
    await one(owner.from('orders').update({ status: 'DELIVERED' }).eq('id', id).select('id'))
    o = await order(id)
    assert.equal(o.status, 'CLOSED')
    assert.equal((await paysOf(id)).length, 1)
})

test('adelantar intercambia solo si la fila sigue igual; el reenvío no deshace', async () => {
    const a = await sell({ pay: false })
    const b = await sell({ pay: false })
    const [x, y] = [await order(a), await order(b)]
    const move = { p_a: a, p_a_at: x.queue_at, p_b: b, p_b_at: y.queue_at }
    assert.equal(await one(c.rpc('pos_queue_swap', move)), true)
    assert.equal(await one(c.rpc('pos_queue_swap', move)), true, 'reenvío')
    assert.equal((await order(a)).queue_at, y.queue_at)
    assert.equal(await one(c.rpc('pos_queue_swap', { ...move, p_a_at: x.created_at, p_b_at: x.created_at })), false, 'visto desfasado')
    assert.equal((await order(a)).queue_at, y.queue_at)
    const intruder = await as('intruso')
    await intruder.rpc('pos_queue_swap', { p_a: a, p_a_at: y.queue_at, p_b: b, p_b_at: x.queue_at })
    assert.equal((await order(a)).queue_at, y.queue_at, 'otro negocio no mueve la fila')
})

test('corte de $3,018: esperado, faltante, fondo, topes y cierre único', async () => {
    const admin = await as('admin')
    const r = await register(admin, w.A, w.mainA)
    const start = await one(admin.rpc('get_cash_register_summary', { p_cash_register_id: r }))
    assert.equal(Number(start.expected_cash), 500, 'turno nuevo con fondo 500')
    for (const [method, amount] of [['cash', 1957], ['card', 677], ['transfer', 384]]) {
        const id = uuid()
        await one(admin.rpc('pos_create_order', {
            p_order: { id, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'takeaway', subtotal_snapshot: amount, total_snapshot: amount, created_by: admin.userId, tracks_prep: true },
            p_items: [itemRow(id, w.A, w.soda, 1, amount)],
            p_payment: { ...payRow(admin, w.A, id, r, amount), method },
        }))
    }
    const move = (amount) => ({ id: uuid(), business_id: w.A, cash_register_id: r, type: 'out', amount, reason: 'gasto', created_by: admin.userId })
    const tooMuch = await admin.from('cash_movements').insert(move(5000))
    assert.ok(tooMuch.error, 'retiró más de lo que hay')
    await one(admin.from('cash_movements').insert(move(345)))
    const mid = await one(admin.rpc('get_cash_register_summary', { p_cash_register_id: r }))
    assert.equal(Number(mid.expected_cash), 2112)

    const close = (counted, keep, payroll = 0) => admin.rpc('close_cash_register', { p_cash_register_id: r, p_counted_cash: counted, p_keep_float_amount: keep, p_closing_notes: 'faltan 12', p_payroll_amount: payroll })
    assert.ok((await close(2100, 3000)).error, 'dejó más fondo que lo contado')
    assert.ok((await close(2100, 0, 9000)).error, 'sueldo mayor que la caja')
    const sum = await one(close(2100, 500))
    assert.equal(Number(sum.expected_cash), 2112)
    assert.equal(Number(sum.difference), -12)
    assert.equal(Number(sum.withdrawn_cash), 1600)
    const count = async () => (await one(service.from('cash_movements').select('id').eq('cash_register_id', r))).length
    const before = await count()
    assert.ok((await close(2100, 500)).error, 'cerró dos veces')
    assert.equal(await count(), before)
})
