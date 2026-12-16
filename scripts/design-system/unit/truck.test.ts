// Reglas de «Mi fila». node --import ./scripts/design-system/unit/register.mjs --test scripts/design-system/unit/truck.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { balanceOf, buildQueue, callNumber, cashSuggestions, cents, keypad, money, nextAction, nextCallNumber, repeatedNumbers } from '../../../src/lib/truck/queue.ts'
import type { LocalOrder } from '../../../src/lib/offline/pos-ops.ts'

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
