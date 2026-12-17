// ¿Lo que un equipo con la app PUBLICADA (origin/main) guardó sin internet sube bien a la base ya migrada?
// Ejecuta el código de subida de origin/main, sin tocarlo, contra la base LOCAL recién sembrada:
//   node docker/local/env.mjs up && node docker/local/env.mjs migrate && node docker/local/seed.mjs
//   node tests/db/prod-outbox.mjs          la app publicada
//   node tests/db/prod-outbox.mjs nueva    la app de esta rama subiendo operaciones con la forma antigua
// Termina con error si algo no sube: hoy hay casos conocidos (ver GASTROOS_ENTREGA_FINAL.md).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { register as hooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { as, one, service, uuid, world, psql } from './helpers.mjs'

hooks(new URL('../../scripts/design-system/unit/hooks.mjs', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'prod-outbox-'))
for (const f of ['pos-ops.ts', 'net.ts']) writeFileSync(join(dir, f), execFileSync('git', ['show', `origin/main:src/lib/offline/${f}`]))
writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
const nueva = process.argv[2] === 'nueva'
const { runOpRemote } = await import(nueva ? '../../src/lib/offline/pos-ops.ts' : pathToFileURL(join(dir, 'pos-ops.ts')).href)

const w = await world()
const cashier = await as('cajero')
psql(`update businesses set limits_orders_day=10000 where id='${w.A}'`)
const open = await one(cashier.from('cash_registers').select('id').eq('opened_by', cashier.userId).eq('status', 'open').maybeSingle())
const now = () => new Date().toISOString()
const results = []
const late = new Date(Date.now() - 3 * 3600_000).toISOString()

const item = (orderId, product, quantity = 1, extra = {}) => ({ id: uuid(), order_id: orderId, business_id: w.A, product_id: product.id, name_snapshot: product.name, price_snapshot: Number(product.price), quantity, notes: null, ...extra })
const pay = (orderId, reg, amount, method = 'cash') => ({ id: uuid(), order_id: orderId, business_id: w.A, cash_register_id: reg, amount, method, status: 'paid', paid_at: now(), created_by: cashier.userId })
const orderRow = (id, status, subtotal, extra = {}) => ({ id, business_id: w.A, branch_id: w.mainA, status, service_type: 'takeaway', table_number: null, customer_name: 'Sin red', customer_phone: null, delivery_address: null, delivery_reference: null, pay_with: null, subtotal_snapshot: subtotal, discount_amount: 0, discount_reason: null, total_snapshot: subtotal, created_by: cashier.userId, created_at: late, ...extra })
/** Una venta como la arma la app publicada. */
function sale(reg, { status = 'READY', paid = true, qty = 2, extra = {}, items } = {}) {
    const id = uuid()
    const lines = items ? items(id) : [item(id, w.soda, qty), item(id, w.horchata, 1)]
    const sub = lines.reduce((s, i) => s + i.price_snapshot * i.quantity, 0)
    const total = sub - (extra.discount_amount || 0)
    return { id, total, op: { kind: 'create', localFolio: '', order: orderRow(id, status, sub, { total_snapshot: total, ...extra }), items: lines, payment: paid ? pay(id, reg, total) : null } }
}
const run = (op, { client = cashier, retry = false } = {}) => (nueva ? runOpRemote(client, op, late) : runOpRemote(client, op, retry, late))
const state = (id) => one(service.from('orders').select('status, total_snapshot, paid_total, is_paid, folio, order_items(quantity), payments(amount, status)').eq('id', id).single())

async function check(name, fn) {
    let step = ''
    try {
        const note = await fn((s) => { step = s })
        results.push(['✔', name, note || ''])
    } catch (e) {
        results.push(['✖', name, `${step ? `${step}: ` : ''}${e.message}${e.code ? ` (${e.code})` : ''}`])
    }
}
const expect = (ok, msg) => { if (!ok) throw new Error(msg) }
/** La orden quedó completa: productos, pago y total cuadrados. */
async function complete(id, total, status) {
    const o = await state(id)
    expect(o.order_items.length > 0, 'sin productos')
    expect(Number(o.total_snapshot) === total, `total ${o.total_snapshot} ≠ ${total}`)
    expect(Number(o.paid_total) === total && o.is_paid, `pagado ${o.paid_total}`)
    if (status) expect(o.status === status, `estado ${o.status} ≠ ${status}`)
}

let reg = open?.id
await check('abrir turno hecho sin internet', async () => {
    if (reg) return 'ya había turno abierto'
    reg = uuid()
    await run({ kind: 'open_register', register: { id: reg, business_id: w.A, branch_id: w.mainA, opened_by: cashier.userId, opened_at: late, opening_amount: 500, status: 'open' } })
})
for (const status of ['READY', 'IN_PREP']) await check(`25 ventas cobradas (${status}); productos y cobro viajan a la vez`, async () => {
    for (let i = 0; i < 25; i++) {
        const s = sale(reg, { status })
        await run(s.op)
        await complete(s.id, s.total, status)
    }
})
await check('reenvío de una venta ya subida (se perdió la respuesta)', async () => {
    const s = sale(reg)
    const a = await run(s.op), b = await run(s.op, { retry: true })
    expect(a.folio === b.folio, 'cambió el folio')
    await run(s.op)
    await complete(s.id, s.total)
    expect((await state(s.id)).payments.length === 1, 'cobro duplicado')
})
await check('pedido sin cobrar → agregar productos → cobrar → finalizar', async () => {
    const s = sale(reg, { status: 'OPEN', paid: false })
    await run(s.op)
    await run({ kind: 'add_items', orderId: s.id, items: [item(s.id, w.soda, 1)], reopen: false })
    const total = s.total + Number(w.soda.price)
    await run({ kind: 'pay', orderId: s.id, payment: pay(s.id, reg, total) })
    await run({ kind: 'close', orderId: s.id })
    await complete(s.id, total, 'CLOSED')
})
await check('agregar a una cuenta ya pagada (vuelve a cobrarse la diferencia)', async () => {
    const s = sale(reg)
    await run(s.op)
    await run({ kind: 'add_items', orderId: s.id, items: [item(s.id, w.soda, 1)], reopen: true })
    await run({ kind: 'pay', orderId: s.id, payment: pay(s.id, reg, Number(w.soda.price)) })
    await complete(s.id, s.total + Number(w.soda.price))
})
await check('datos, teléfono, salida a domicilio y cancelar sin cobrar', async (at) => {
    const s = sale(reg, { status: 'OPEN', paid: false, extra: { service_type: 'delivery', delivery_address: 'Calle 1', customer_name: 'Solo una vez' } })
    at('alta'); await run(s.op)
    at('datos'); await run({ kind: 'details', orderId: s.id, patch: { delivery_reference: 'portón' } })
    at('teléfono'); await run({ kind: 'phone', orderId: s.id, phone: '9611234567' })
    at('salida'); await run({ kind: 'dispatch', orderId: s.id, at: now() })
    at('cancelar'); await run({ kind: 'cancel', orderId: s.id, reason: 'no contestó' })
    expect((await state(s.id)).status === 'CANCELLED', 'no se canceló')
})
await check('precio que subió hace poco: la venta guardada con el precio anterior entra', async () => {
    psql(`update products set price=price+5 where id='${w.soda.id}'`)
    try { const s = sale(reg); await run(s.op); await complete(s.id, s.total) } finally { psql(`update products set price=price-5 where id='${w.soda.id}'`) }
})
/** La venta se rechaza: qué queda en la base, y si entra al reintentar después del remedio. */
async function rejected(s, remedy) {
    const error = await run(s.op).then(() => null, (e) => e)
    expect(error, 'se aceptó')
    const o = await one(service.from('orders').select('order_items(id), payments(amount)').eq('id', s.id).maybeSingle())
    const left = o ? `queda una orden con ${o.order_items.length} productos y ${o.payments.length} cobros` : 'no queda nada en la base'
    psql(remedy)
    await run(s.op, { retry: true })
    await complete(s.id, s.total)
    throw new Error(`rechazada («${error.message}»); ${left}; con el remedio y «Reintentar» entra completa`)
}
await check('precio que subió hace MÁS de 48 h: venta vieja con el precio anterior', async () => {
    psql(`update products set price=price+5 where id='${w.soda.id}'; update products set price_changed_at=now()-interval '3 days' where id='${w.soda.id}'`)
    const s = sale(reg)
    try { await rejected(s, `update products set price_changed_at=now() where id='${w.soda.id}'`) } finally { psql(`update products set price=price-5 where id='${w.soda.id}'`) }
})
await check('precio cambiado ANTES de migrar (sin fecha de cambio): venta guardada con el anterior', async () => {
    psql(`update products set price=price+5 where id='${w.soda.id}'; update products set price_changed_at=null where id='${w.soda.id}'`)
    const s = sale(reg)
    try { await rejected(s, `update products set price_changed_at=now() where id='${w.soda.id}'`) } finally { psql(`update products set price=price-5 where id='${w.soda.id}'`) }
})
await check('producto desactivado después de la venta', async () => {
    psql(`update products set active=false where id='${w.horchata.id}'`)
    try { const s = sale(reg); await run(s.op); await complete(s.id, s.total) } finally { psql(`update products set active=true where id='${w.horchata.id}'`) }
})
await check('venta con descuento hecha por un cajero SIN permiso de descuento', async () => {
    psql(`update businesses set permission_overrides='{}' where id='${w.A}'`)
    const s = sale(reg, { extra: { discount_amount: 10, discount_reason: 'frecuente' } })
    await rejected(s, `update businesses set permission_overrides='{"order:discount":["CASHIER"]}' where id='${w.A}'`)
})
await check('teléfono agregado a un pedido cuyo nombre ya era cliente sin teléfono', async () => {
    const extra = { customer_name: 'Repetida' }
    await run(sale(reg, { extra }).op)
    const s = sale(reg, { extra })
    await run(s.op)
    await run({ kind: 'phone', orderId: s.id, phone: '9610000001' })
})
await check('la misma venta con descuento, con el permiso concedido', async () => {
    psql(`update businesses set permission_overrides='{"order:discount":["CASHIER"]}' where id='${w.A}'`)
    const s = sale(reg, { extra: { discount_amount: 10, discount_reason: 'frecuente' } })
    await run(s.op)
    await complete(s.id, s.total)
})
await check('entrada de efectivo y corte hechos sin internet, después de sus ventas', async () => {
    await run({ kind: 'cash_move', move: { id: uuid(), cash_register_id: reg, business_id: w.A, type: 'in', amount: 50, reason: 'cambio', created_by: cashier.userId, created_at: late } })
    const { expected_cash } = await one(cashier.rpc('get_cash_register_summary', { p_cash_register_id: reg }))
    await run({ kind: 'close_register', close: { registerId: reg, countedCash: expected_cash, keepFloat: 0, payroll: 0, notes: null, at: now() } })
})
await check('venta rezagada de OTRO equipo que llega con ese turno ya cerrado', async () => {
    const s = sale(reg)
    await run(s.op)
    await complete(s.id, s.total)
})

for (const r of results) console.log(r.join(' '))
const bad = results.filter((r) => r[0] === '✖').length
console.log(`${results.length - bad} bien, ${bad} con error`)
process.exit(0)
