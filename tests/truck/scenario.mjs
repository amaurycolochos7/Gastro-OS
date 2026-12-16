// Escenario FICTICIO del food truck sobre la base local recién sembrada (docker/local/seed.mjs):
// carta corta, turno abierto del cajero y los pedidos 41 a 44 de la especificación.
// Uso: node tests/truck/scenario.mjs [--vacio]   (--vacio: sin pedidos ni turno)
import { randomUUID as uuid } from 'node:crypto'
import { psql } from '../../docker/local/env.mjs'

const q = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`)
const one = (sql) => psql(sql).trim()
const A = one("select id from businesses where name in ('Demo Restaurante A','La Brasa')")
const branch = one(`select id from branches where business_id='${A}' and is_default`)
const cashier = one("select id from auth.users where email='cajero@demo.test'")
const ins = (table, rows) => rows.map((r) => `insert into ${table} (${Object.keys(r).join(',')}) values (${Object.values(r).map(q).join(',')});`).join('\n') + '\n'

let sql = `update businesses set name='La Brasa', kitchen_enabled=true, limits_products=500, limits_orders_day=1000,
  permission_overrides='{"order:discount":["CASHIER"],"order:change_status":["CASHIER"]}' where id='${A}';
update products set deleted_at=now(), active=false where business_id='${A}';
delete from categories where business_id='${A}';
`
const cats = ['Hamburguesas', 'Complementos', 'Bebidas'].map((name, position) => ({ id: uuid(), business_id: A, name, position }))
const menu = [['Clásica', 95, 0], ['Doble queso', 125, 0], ['BBQ con tocino', 135, 0], ['Hawaiana', 118, 0], ['Pollo crujiente', 108, 0],
    ['Papas a la francesa', 45, 1], ['Aros de cebolla', 55, 1], ['Nachos', 80, 1], ['Refresco 600 ml', 28, 2], ['Agua de horchata', 30, 2], ['Limonada mineral', 38, 2], ['Malteada de vainilla', 68, 2]]
    .map(([name, price, c]) => ({ id: uuid(), business_id: A, category_id: cats[c].id, name, price, active: true }))
const soda = { id: uuid(), business_id: A, name: 'Refresco 600 ml (botella)', unit: 'pz', stock_current: 48, stock_min: 10, track_mode: 'auto' }
menu.find((p) => p.name === 'Refresco 600 ml').inventory_item_id = soda.id
sql += `update inventory_items set deleted_at=now() where business_id='${A}' and name='${soda.name}';\n`
sql += ins('categories', cats) + ins('inventory_items', [soda]) + ins('products', menu.map((p) => ({ inventory_item_id: null, ...p })))
sql += ins('product_extras', [['Queso extra', 15], ['Tocino', 20], ['Sin cebolla', 0], ['Salsa aparte', 0]].map(([name, price], position) => ({ id: uuid(), business_id: A, category_id: cats[0].id, name, price, position, active: true })))

if (!process.argv.includes('--vacio')) {
    const reg = uuid()
    const at = (min) => new Date(Date.now() - min * 60_000).toISOString()
    sql += ins('cash_registers', [{ id: reg, business_id: A, branch_id: branch, status: 'open', opened_by: cashier, opened_at: at(95), opening_amount: 500 }])
    let folio = 40
    const P = (n) => menu.find((p) => p.name === n)
    const order = (name, n, status, min, lines, pay, extra = {}) => {
        const id = uuid()
        const total = lines.reduce((s, [p, c]) => s + P(p).price * c, 0)
        folio += 1
        sql += ins('orders', [{
            id, business_id: A, branch_id: branch, folio: `GOS-${String(folio).padStart(6, '0')}`, status, service_type: 'takeaway',
            table_number: name, customer_name: name, subtotal_snapshot: total, total_snapshot: total, created_by: cashier,
            created_at: at(min), call_number: n, tracks_prep: true, queue_at: at(min), ...extra,
        }])
        sql += ins('order_items', lines.map(([p, quantity, notes]) => ({ id: uuid(), order_id: id, business_id: A, branch_id: branch, product_id: P(p).id, name_snapshot: p, price_snapshot: P(p).price, quantity, notes: notes || null, created_at: at(min) })))
        // Insertar productos en un pedido listo lo devuelve a la fila: la etapa del escenario se fija después.
        sql += `update orders set status='${status}'${extra.ready_at ? `, ready_at='${extra.ready_at}'` : ''} where id='${id}';\n`
        if (pay) sql += ins('payments', [{ id: uuid(), order_id: id, business_id: A, branch_id: branch, cash_register_id: reg, amount: total, method: pay, status: 'paid', paid_at: at(min), created_by: cashier }])
    }
    order('Luna', 41, 'READY', 14, [['BBQ con tocino', 1], ['Papas a la francesa', 1]], 'card', { ready_at: at(4) })
    order('Memo', 42, 'READY', 11, [['Clásica', 1]], null, { ready_at: at(2) })
    order('Dani', 43, 'IN_PREP', 8, [['Clásica', 1, 'Sin cebolla · Salsa aparte'], ['Malteada de vainilla', 1]], 'cash', { prep_started_at: at(6) })
    order('Luis', 44, 'OPEN', 3, [['BBQ con tocino', 1]], null)
    sql += `insert into folio_sequences(business_id,last_folio) values ('${A}',${folio}) on conflict (business_id) do update set last_folio=${folio};\n`
}
psql(sql)
console.log('Escenario del food truck listo: cajero@demo.test / Demo1234!')
