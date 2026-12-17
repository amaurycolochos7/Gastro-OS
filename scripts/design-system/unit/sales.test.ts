// Reglas de venta. node --import ./scripts/design-system/unit/register.mjs --test scripts/design-system/unit/sales.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { balanceOf, buildQueue, callNumber, cashSuggestions, cents, keypad, money, nextAction, nextCallNumber, repeatedNumbers } from '../../../src/lib/pos/queue.ts'
import { applyOpLocal, type LocalOrder, type PosOp } from '../../../src/lib/offline/pos-ops.ts'
import { addUnit, changeUnit, diffLines, removeOne, hasChanges, linesFromOrder, noteOf, parseNotes, unitPrice } from '../../../src/app/dashboard/pos/model.ts'
import type { Product, ProductExtra } from '../../../src/lib/types.ts'

// El total sale de los renglones: por omisión, uno del importe de `total_snapshot` (100).
const order = (p: Partial<LocalOrder>): LocalOrder => ({
  id: 'x', folio: 'GOS-000043', status: 'OPEN', total_snapshot: 100, paid: 0, items: [{ id: 'i', name_snapshot: 'x', quantity: 1, price_snapshot: p.total_snapshot ?? 100 }], created_at: '2026-01-01T12:00:00Z', ...p,
} as LocalOrder)

test('cambio y faltante de $226 con centavos exactos', () => {
  const change = (received: number) => (cents(received) - cents(226)) / 100
  assert.equal(change(200), -26)
  assert.equal(change(300), 74)
  assert.equal(change(301.5), 75.5)
  assert.equal(change(226), 0)
  assert.equal(money(75.5), '$75.50')
})

test('teclado: escribir reemplaza la propuesta; borrar deja vacío', () => {
  assert.equal(keypad('226.00', '2', true), '2')
  assert.equal(keypad('2', '0', false), '20')
  assert.equal(keypad('301.5', '0', false), '301.50')
  assert.equal(keypad('301.50', '1', false), '301.50', 'dos decimales como máximo')
  assert.equal(keypad('226.00', 'del', true), '')
  assert.equal(keypad('', '.', false), '0.')
})

test('billetes sugeridos siempre mayores que el total', () => {
  assert.deepEqual(cashSuggestions(226), [250, 300, 500])
  assert.ok(cashSuggestions(500).every((a) => a > 500))
  assert.deepEqual(cashSuggestions(0), [])
})

test('saldo y preparación son independientes', () => {
  assert.equal(balanceOf(order({ total_snapshot: 208, paid: 163 })), 45)
  assert.equal(balanceOf(order({ total_snapshot: 0.3, paid: 0.1 + 0.2 })), 0)
  assert.equal(nextAction(order({ status: 'OPEN', paid: 100 }), false).kind, 'start')
  assert.equal(nextAction(order({ status: 'READY' }), false).kind, 'collect')
  assert.equal(nextAction(order({ status: 'READY', paid: 100 }), false).kind, 'deliver')
  assert.equal(nextAction(order({ status: 'READY' }), true).kind, 'verify', 'cobro dudoso: no se cobra a ciegas')
})

test('la fila: listos por hora de listo, espera por llegada o adelanto, deudores aparte', () => {
  const q = buildQueue([
    order({ id: 'a', status: 'OPEN', created_at: '2026-01-01T12:00:00Z' }),
    order({ id: 'b', status: 'OPEN', created_at: '2026-01-01T12:05:00Z', queue_at: '2026-01-01T11:59:00Z' }),
    order({ id: 'c', status: 'READY', ready_at: '2026-01-01T12:10:00Z' }),
    order({ id: 'd', status: 'READY', ready_at: '2026-01-01T12:02:00Z' }),
    order({ id: 'e', status: 'DELIVERED' }),
    order({ id: 'f', status: 'DELIVERED', paid: 100 }),
  ])
  assert.deepEqual(q.waiting.map((o) => o.id), ['b', 'a'])
  assert.deepEqual(q.ready.map((o) => o.id), ['d', 'c'])
  assert.deepEqual(q.owed.map((o) => o.id), ['e'])
})

test('número para llamar: asignado, o final del folio; se avisan los repetidos', () => {
  assert.equal(callNumber({ call_number: 7, folio: 'GOS-000043' }), '7')
  assert.equal(callNumber({ folio: 'GOS-000043' }), '43')
  assert.equal(nextCallNumber([order({ call_number: 12 })], 9), 13)
  assert.deepEqual([...repeatedNumbers([order({ call_number: 3 }), order({ call_number: 3 }), order({ call_number: 4 })])], ['3'])
})

test('40 pedidos se ordenan sin perder ninguno', () => {
  const many = Array.from({ length: 40 }, (_, i) => order({ id: String(i), call_number: i + 1, created_at: new Date(Date.UTC(2026, 0, 1, 12, 40 - i)).toISOString() }))
  const q = buildQueue(many)
  assert.equal(q.waiting.length, 40)
  assert.equal(q.waiting[0].id, '39')
})

const burger = { id: 'p1', name: 'Clásica', price: 120, category_id: 'c1' } as unknown as Product
const cheese = { id: 'e1', name: 'Queso', price: 10 } as unknown as ProductExtra
const saved = () => linesFromOrder({ items: [
  { id: 'i1', product_id: 'p1', name_snapshot: 'Clásica', quantity: 2, price_snapshot: 105, notes: '+ Queso · sin cebolla' },
] } as unknown as Parameters<typeof linesFromOrder>[0], [burger], () => [cheese])

test('lo ya pedido conserva su precio aunque la carta suba', () => {
  const [line] = saved()
  assert.equal(unitPrice(line), 105)
  assert.deepEqual(line.extras?.map((e) => e.name), ['Queso'])
  assert.equal(line.notes, 'sin cebolla')
  assert.equal(hasChanges(diffLines(saved(), saved())), false)
})

test('cambios: quitar uno, agregar más, anotar y agregar otro producto', () => {
  const [line] = saved()
  const less = diffLines(saved(), [{ ...line, quantity: 1 }])
  assert.deepEqual(less.remove, [{ item_id: 'i1', quantity: 1, name: 'Clásica' }])
  assert.equal(less.add.length, 0)
  const more = diffLines(saved(), [{ ...line, quantity: 3, notes: 'término medio' }])
  assert.equal(more.add[0].quantity, 1)
  assert.equal(more.notes[0].notes, '+ Queso · término medio')
  const swap = diffLines(saved(), [{ lineId: 'n', product: burger, quantity: 1 }])
  assert.equal(swap.remove[0].quantity, 2)
  assert.equal(swap.add.length, 1)
})

test('cambio local con devolución: una sola vez aunque se repita', () => {
  const before = order({ total_snapshot: 200, subtotal_snapshot: 200, paid: 200, paymentIds: ['a'], payments: [{ id: 'a', amount: 200, method: 'card', paid_at: '2026-01-01T12:00:00Z' }],
    items: [{ id: 'i1', name_snapshot: 'x', quantity: 2, price_snapshot: 100 }] })
  const op = { kind: 'edit', orderId: 'x', at: '2026-01-01T12:05:00Z', edit: { id: 'ed', order_id: 'x', base: { i1: 2 }, add: [], notes: [], reason: 'cambió',
    remove: [{ item_id: 'i1', quantity: 1 }], refunds: [{ id: 'r', method: 'cash', amount: 100, cash_register_id: 'c' }] } } as unknown as PosOp
  const once = applyOpLocal([before], op)
  const twice = applyOpLocal(once, op)
  for (const [o] of [once, twice]) {
    assert.equal(o.total_snapshot, 100)
    assert.equal(o.paid, 100)
    assert.equal(o.payments?.length, 2)
    assert.equal(o.edits?.[0].removed[0].quantity, 1)
  }
})

const grande = { id: 'b', name: 'Grande', price: 90 } as Product
const ids = () => { let n = 0; return () => `n${++n}` }

test('tocar agrega «con todo»; cambiar una la separa sin tocar las otras', () => {
  const id = ids()
  let lines = [0, 1, 2].reduce((l) => addUnit(l, grande, id), [] as ReturnType<typeof addUnit>)
  assert.deepEqual(lines.map((l) => [l.quantity, l.notes]), [[3, undefined]])
  const first = lines[0].lineId
  lines = changeUnit(lines, first, { sin: ['Cebolla'], extras: [], note: '' }, id)
  assert.deepEqual(lines.map((l) => [l.quantity, l.notes]), [[2, undefined], [1, 'Sin cebolla']])
  assert.equal(lines[1].lineId, first, 'la que se cambia conserva su id')
  lines = changeUnit(lines, first, { sin: [], extras: [], note: '' }, id)
  assert.deepEqual(lines.map((l) => [l.lineId, l.quantity]), [[first, 3]])
})

test('en un pedido guardado, deshacer el cambio no quita ni agrega nada', () => {
  const saved = [{ lineId: 'i1', product: grande, quantity: 2, sent: { id: 'i1', quantity: 2, price: 90, notes: '' } }]
  const changed = changeUnit(saved, 'i1', { sin: [], extras: [], note: 'bien cocida' }, ids())
  assert.deepEqual(diffLines(saved, changed).remove.map((r) => [r.item_id, r.quantity]), [['i1', 1]])
  assert.equal(diffLines(saved, changed).add.length, 1)
  const back = changeUnit(changed, 'i1', { sin: [], extras: [], note: '' }, ids())
  assert.equal(hasChanges(diffLines(saved, back)), false)
  const one = changeUnit([{ ...saved[0], quantity: 1, sent: { ...saved[0].sent, quantity: 1 } }], 'i1', { sin: [], extras: [], note: 'x' }, ids())
  assert.equal(one[0].sent?.id, 'i1', 'con una sola solo cambia la nota')
})

test('«−» quita primero la unidad sin cambios', () => {
  const id = ids()
  let lines = addUnit(addUnit([], grande, id), grande, id)
  lines = changeUnit(lines, lines[0].lineId, { sin: [], extras: [{ id: 'e', name: 'Tocino', price: 15 }], note: '' }, id)
  lines = removeOne(lines, grande.id)
  assert.deepEqual(lines.map((l) => [l.quantity, l.extras?.length ?? 0]), [[1, 1]])
  assert.equal(removeOne(lines, grande.id).length, 0)
})

test('las notas guardadas vuelven a «quitar» solo con ingredientes configurados', () => {
  const list = ['Cebolla', 'Tomate']
  assert.deepEqual(parseNotes('Sin cebolla, tomate · bien cocida', list), { sin: ['Cebolla', 'Tomate'], note: 'bien cocida' })
  assert.deepEqual(parseNotes('Sin prisa', list), { sin: [], note: 'Sin prisa' })
  assert.equal(noteOf({ sin: ['Cebolla'], extras: [], note: ' doradita ' }), 'Sin cebolla · doradita')
})
