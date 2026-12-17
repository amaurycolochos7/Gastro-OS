// Demostración LOCAL con la carta pública de Burger Club, sobre una base recién sembrada (docker/local/seed.mjs).
// Uso: node tests/sales/local.mjs demo    (borra la base local y la vuelve a llenar)
// Los ingredientes que se pueden quitar son SUPUESTOS para la demo: falta que el propietario los confirme.
import { randomUUID as uuid } from 'node:crypto'
import { psql } from '../../docker/local/env.mjs'

const q = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`)
const one = (sql) => psql(sql).trim()
const A = one("select id from businesses where name in ('Demo Restaurante A','La Brasa','Burger Club')")
const branch = one(`select id from branches where business_id='${A}' and is_default`)
const cashier = one("select id from auth.users where email='cajero@demo.test'")
const ins = (table, rows) => rows.map((r) => `insert into ${table} (${Object.keys(r).join(',')}) values (${Object.values(r).map(q).join(',')});`).join('\n') + '\n'
const at = (min) => new Date(Date.now() - min * 60_000).toISOString()

let sql = `update businesses set name='Burger Club', operation_mode='counter', kitchen_enabled=true, dine_in_enabled=false, limits_products=500, limits_orders_day=1000,
  permission_overrides='{"order:discount":["CASHIER"],"order:change_status":["CASHIER"]}' where id='${A}';
update products set deleted_at=now(), active=false where business_id='${A}';
delete from categories where business_id='${A}';
`
const cats = ['Hamburguesa', 'Papas', 'Frappe'].map((name, position) => ({ id: uuid(), business_id: A, name, position }))
const menu = [['Grande', 90, 0], ['A la Francesa', 60, 1], ['Crisscot', 70, 1], ['Gajo', 60, 1], ['Gansito', 65, 2], ['Mazapan', 65, 2], ['Oreo', 65, 2]]
    .map(([name, price, c]) => ({ id: uuid(), business_id: A, category_id: cats[c].id, name, price, active: true }))
const extras = [
    [0, [['Piña', 10], ['Tocino', 15], ['Quesillo', 15], ['Aderezo extra', 10], ['Doble Carne', 30], ['Queso amarillo', 15]]],
    [1, [['Aderezo Chimichurri', 15], ['Aderezo BBQ', 15], ['Aderezo Catsup', 15]]],
    [2, [['Chantilly', 30], ['Chocolate', 15]]],
].flatMap(([c, list]) => list.map(([name, price], position) => ({ id: uuid(), business_id: A, category_id: cats[c].id, name, price, position, active: true })))
sql += ins('categories', cats) + ins('products', menu) + ins('product_extras', extras)
sql += `insert into wa_settings(business_id, enabled, bot_ingredients, bot_ingredient_category_ids)
  values ('${A}', false, 'Cebolla, Tomate, Lechuga, Chile, Mayonesa, Catsup, Mostaza', array['${cats[0].id}']::uuid[])
  on conflict (business_id) do update set enabled=false, bot_ingredients=excluded.bot_ingredients, bot_ingredient_category_ids=excluded.bot_ingredient_category_ids;\n`
const stock = [['Pan de hamburguesa', 'pz', 60, 20], ['Carne 150 g', 'pz', 45, 20], ['Papa', 'kg', 8, 10], ['Tocino', 'kg', 2, 1]]
    .map(([name, unit, stock_current, stock_min]) => ({ id: uuid(), business_id: A, name, unit, stock_current, stock_min }))
sql += `update inventory_items set deleted_at=now() where business_id='${A}';\n` + ins('inventory_items', stock)

const reg = uuid()
sql += ins('cash_registers', [{ id: reg, business_id: A, branch_id: branch, status: 'open', opened_by: cashier, opened_at: at(180), opening_amount: 500 }])
sql += ins('cash_movements', [{ id: uuid(), business_id: A, branch_id: branch, cash_register_id: reg, type: 'out', amount: 80, reason: 'Compra de hielo', created_by: cashier }])
let folio = 0
const P = (n) => menu.find((p) => p.name === n)
const E = (n) => extras.find((e) => e.name === n)
/** lines: [producto, cantidad, [extras], nota] */
const order = (name, status, min, lines, pay, extra = {}) => {
    const id = uuid()
    const rows = lines.map(([p, quantity, ex = [], note]) => ({
        id: uuid(), order_id: id, business_id: A, branch_id: branch, product_id: P(p).id, name_snapshot: p, quantity,
        price_snapshot: P(p).price + ex.reduce((s, x) => s + E(x).price, 0),
        notes: [ex.map((x) => `+ ${x}`).join(', '), note].filter(Boolean).join(' · ') || null, created_at: at(min),
    }))
    const total = rows.reduce((s, r) => s + r.price_snapshot * r.quantity, 0)
    folio += 1
    sql += ins('orders', [{
        id, business_id: A, branch_id: branch, folio: `GOS-${String(folio).padStart(6, '0')}`, status: 'OPEN', service_type: 'takeaway',
        table_number: name, customer_name: name, subtotal_snapshot: total, total_snapshot: total, created_by: cashier,
        created_at: at(min), call_number: folio, tracks_prep: true, queue_at: at(min), ...extra,
    }])
    sql += ins('order_items', rows)
    if (pay) sql += ins('payments', [{ id: uuid(), order_id: id, business_id: A, branch_id: branch, cash_register_id: reg, amount: total, method: pay, status: 'paid', paid_at: at(min), created_by: cashier }])
    sql += `update orders set status='${status}'${status === 'READY' ? `, ready_at='${at(2)}'` : ''} where id='${id}';\n`
}
// Ventas anteriores del turno (ya entregadas)
order('Sofía León', 'CLOSED', 150, [['Grande', 2, ['Tocino']], ['A la Francesa', 1]], 'cash')
order('Memo Díaz', 'CLOSED', 120, [['Grande', 1], ['Oreo', 1, ['Chantilly']]], 'card')
order('Guillermo Paz', 'CLOSED', 90, [['Crisscot', 2], ['Gansito', 2]], 'transfer')
order('Karla', 'CLOSED', 55, [['Grande', 3, ['Doble Carne']]], 'cash')
// En la fila
order('Luna', 'READY', 14, [['Grande', 1], ['A la Francesa', 1]], 'card')
order('Guadalupe Ruiz', 'READY', 11, [['Grande', 1, ['Tocino']]], null, { service_type: 'delivery', delivery_address: 'Av. Central 120', delivery_reference: 'portón negro', customer_phone: '9611234567' })
order('Dani', 'IN_PREP', 17, [['Grande', 1, [], 'Sin cebolla'], ['Oreo', 1]], 'cash')
order('Luis', 'OPEN', 3, [['Grande', 2, ['Quesillo']], ['Gajo', 1, ['Aderezo BBQ']]], null)
sql += `insert into folio_sequences(business_id,last_folio) values ('${A}',${folio}) on conflict (business_id) do update set last_folio=${folio};\n`
for (const [name, phone] of [['Guadalupe Ruiz', '9611234567'], ['Guillermo Paz', '9619876543'], ['Sofía León', '9615550101'], ['Memo Díaz', '9617778899']]) {
    sql += `insert into customers(business_id, phone, name) values ('${A}', '${phone}', '${name}') on conflict do nothing;\n`
}
// Solo dos personas (dueño y cajero), una sola sucursal y el menú en línea en /m/burgerclub.
sql += `delete from business_memberships where business_id='${A}' and user_id not in (select id from auth.users where email in ('owner@demo.test','cajero@demo.test'));
delete from branches where business_id='${A}' and not is_default;
update businesses set menu_slug='burgerclub' where id='${A}';
update wa_settings set web_menu_enabled=true where business_id='${A}';\n`
psql(sql)
console.log('Demo Burger Club lista · contraseña Demo1234!\n  dueño:  owner@demo.test\n  cajero: cajero@demo.test (turno abierto)')
