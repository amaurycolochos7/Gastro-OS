// supabase/customers-admin.sql y customers-delete.sql: apartado «Clientes», lo que escribe el negocio no se pisa y la fusión nombre → teléfono.
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, service, uuid, world, psql, itemRow } from './helpers.mjs'

let w, owner, admin, cashier, ownerB
const P1 = '5570000001', P2 = '5570000002', P3 = '5570000003'
before(async () => {
    w = await world()
    owner = await as('owner'); admin = await as('admin'); cashier = await as('cajero'); ownerB = await as('mostrador')
})

const save = (c, id, name, phone, biz = w.A) => one(c.rpc('admin_save_customer', { p_business_id: biz, p_id: id, p_name: name, p_phone: phone }))
const saveAddr = (c, customer, id, a) => one(c.rpc('admin_save_customer_address', {
    p_customer_id: customer, p_id: id, p_address: a.address, p_reference: a.reference ?? '', p_map_url: a.url ?? null, p_lat: a.lat ?? null, p_lng: a.lng ?? null, p_primary: a.primary ?? false,
}))
const cust = (id) => one(service.from('customers').select('*, customer_addresses(*)').eq('id', id).single())
const byPhone = async (phone) => (await one(service.from('customers').select('id').eq('business_id', w.A).eq('phone', phone).single())).id
/** Pedido como lo sube el cajero (orden y renglón sueltos). */
async function sale(extra) {
    const id = uuid()
    const folio = await one(cashier.rpc('get_next_folio', { p_business_id: w.A }))
    await one(cashier.from('orders').insert({ id, folio, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'delivery', created_by: cashier.userId, subtotal_snapshot: 30, total_snapshot: 30, ...extra }))
    await one(cashier.from('order_items').insert([itemRow(id, w.A, w.soda)]))
    return id
}

let lucia, home
test('el dueño y el administrador crean y editan; el cajero solo lee', async () => {
    const r = await save(owner, null, '  Lucía   Ramos ', P1)
    assert.equal(r.ok, true)
    lucia = r.id
    assert.equal((await cust(lucia)).name, 'Lucía Ramos')
    const a = await saveAddr(admin, lucia, null, { address: 'Av. Central 10, Centro', reference: 'Portón negro', lat: 16.75, lng: -93.11, primary: true })
    assert.equal(a.ok, true)
    home = a.id
    assert.equal((await save(cashier, lucia, 'Otra', P1)).code, 'FORBIDDEN')
    assert.equal((await saveAddr(cashier, lucia, home, { address: 'Hackeada' })).code, 'FORBIDDEN')
    const direct = await cashier.from('customers').update({ name: 'x' }).eq('id', lucia).select()
    assert.ok(direct.error || direct.data.length === 0, 'el cajero escribió directo')
    const seen = await one(cashier.from('customers').select('name, customer_addresses(address, reference, is_primary, lat)').eq('id', lucia).single())
    assert.equal(seen.customer_addresses[0].reference, 'Portón negro')
})

test('otro negocio no ve ni cambia', async () => {
    assert.deepEqual(await one(ownerB.from('customers').select('id').eq('id', lucia)), [])
    assert.equal((await save(ownerB, lucia, 'Robo', P2)).code, 'FORBIDDEN')
    assert.equal((await saveAddr(ownerB, lucia, home, { address: 'Robo' })).code, 'FORBIDDEN')
    assert.equal((await save(ownerB, lucia, 'Robo', P2, w.B)).code, 'NOT_FOUND')
})

test('teléfono o nombre repetidos: mensaje, sin fusionar ni borrar', async () => {
    const other = (await save(owner, null, 'Mario', P2)).id
    const r = await save(owner, other, 'Mario', P1)
    assert.deepEqual([r.ok, r.code, r.other], [false, 'PHONE_TAKEN', 'Lucía Ramos'])
    assert.equal((await cust(other)).phone, P2)
    assert.equal((await cust(lucia)).name, 'Lucía Ramos')
    await save(owner, null, 'Sin Fono', null)
    assert.equal((await save(owner, other, 'sin fono', null)).code, 'NAME_TAKEN')
    assert.equal((await save(owner, other, 'Mario', '123')).code, 'BAD_PHONE')
    assert.equal((await saveAddr(owner, lucia, null, { address: 'av. central 10, centro' })).code, 'DUPLICATE_ADDRESS')
    assert.equal((await saveAddr(owner, lucia, null, { address: 'x', url: 'javascript:alert(1)' })).code, 'BAD_URL')
})

test('un pedido no pisa lo que escribió el negocio; otra dirección se guarda aparte', async () => {
    await sale({ customer_name: 'lu', customer_phone: P1, delivery_address: 'AV. CENTRAL 10, CENTRO', delivery_reference: 'tocar fuerte · Ubicación del cliente: https://maps.google.com/?q=1.000000,2.000000' })
    let c = await cust(lucia)
    assert.equal(c.name, 'Lucía Ramos')
    assert.equal(c.customer_addresses.length, 1)
    assert.equal(c.customer_addresses[0].reference, 'Portón negro')
    assert.equal(Number(c.customer_addresses[0].lat), 16.75)
    assert.equal(c.customer_addresses[0].uses, 1)
    await sale({ customer_name: 'lu', customer_phone: P1, delivery_address: 'Oficina Norte 5', delivery_reference: 'piso 2 · Ubicación del cliente: https://maps.google.com/?q=16.700000,-93.100000' })
    c = await cust(lucia)
    assert.equal(c.customer_addresses.length, 2)
    const office = c.customer_addresses.find((a) => a.address === 'Oficina Norte 5')
    assert.deepEqual([office.admin_edited_at, office.is_primary, Number(office.lat), Number(office.lng)], [null, false, 16.7, -93.1])
    assert.equal(c.customer_addresses.find((a) => a.id === home).is_primary, true)
    // Lo aprendido de pedidos sí se actualiza con el siguiente pedido (como antes).
    await sale({ customer_phone: P1, delivery_address: 'Oficina Norte 5', delivery_reference: 'piso 3' })
    assert.equal((await cust(lucia)).customer_addresses.find((a) => a.address === 'Oficina Norte 5').reference, 'piso 3')
})

test('error conocido: poner teléfono a un pedido de un cliente sin él (antes 27000)', async () => {
    const name = 'Beto Sin Numero'
    const c0 = (await save(owner, null, name, null)).id
    await saveAddr(owner, c0, null, { address: 'Calle 2 #3', reference: 'casa azul', primary: true })
    const first = await sale({ customer_name: name })
    const second = await sale({ customer_name: name, delivery_address: 'Calle 2 #3' })
    psql(`update orders set status='CANCELLED' where id='${first}'`)
    await one(cashier.from('orders').update({ customer_phone: P3 }).eq('id', second))
    const id = await byPhone(P3)
    const c = await cust(id)
    assert.equal(c.orders_count, 3, 'los dos del nombre + el del teléfono')
    assert.equal(c.customer_addresses.length, 1)
    assert.deepEqual([c.customer_addresses[0].reference, c.customer_addresses[0].is_primary, !!c.customer_addresses[0].admin_edited_at], ['casa azul', true, true])
    const orders = await one(service.from('orders').select('customer_id').in('id', [first, second]))
    assert.ok(orders.every((o) => o.customer_id === id))
    assert.deepEqual(await one(service.from('customers').select('id').eq('id', c0)), [])
})

test('la app publicada sigue leyendo y vendiendo igual', async () => {
    const rows = await one(cashier.from('customers').select('id, name, phone, orders_count, customer_addresses(address, reference, last_used_at)').eq('business_id', w.A).limit(3))
    assert.ok(rows.length > 0)
    await sale({ customer_name: 'Cliente Viejo', customer_phone: '5570000009', delivery_address: 'Uno 1', delivery_reference: 'ref' })
    assert.equal((await cust(await byPhone('5570000009'))).name, 'Cliente Viejo')
})

// ── Eliminar (supabase/customers-delete.sql) ───────────────────────────────
const del = (c, id) => one(c.rpc('admin_delete_customer', { p_customer_id: id }))
const delAddr = (c, id) => one(c.rpc('admin_delete_customer_address', { p_address_id: id }))
const row = async (id) => (await one(service.from('orders').select('*').eq('id', id).single()))
const strip = (o) => { const { customer_id, ...rest } = o; return rest }

test('eliminar: solo dueño y administrador, de su negocio', async () => {
    const c = (await save(owner, null, 'Para Borrar', '5571000001')).id
    const a = (await saveAddr(owner, c, null, { address: 'Calle Borrar 1', reference: 'x' })).id
    assert.equal((await del(cashier, c)).code, 'FORBIDDEN')
    assert.equal((await delAddr(cashier, a)).code, 'FORBIDDEN')
    assert.equal((await del(ownerB, c)).code, 'FORBIDDEN')
    assert.equal((await delAddr(ownerB, a)).code, 'FORBIDDEN')
    assert.equal((await del(owner, uuid())).code, 'NOT_FOUND')
    const direct = await cashier.from('customers').delete().eq('id', c).select()
    assert.ok(direct.error || direct.data.length === 0)
    assert.equal((await delAddr(admin, a)).ok, true)
    assert.equal((await cust(c)).customer_addresses.length, 0)
    assert.equal((await del(admin, c)).ok, true)
    assert.deepEqual(await one(service.from('customers').select('id').eq('id', c)), [])
})

test('eliminar: los pedidos quedan idénticos (solo pierden customer_id), entregados, listos y con aviso tardío', async () => {
    const ids = []
    for (let i = 0; i < 3; i++) ids.push(await sale({ customer_name: 'Con Historia', customer_phone: '5571000002', delivery_address: 'Calle Historia 2', delivery_reference: 'ref' }))
    psql(`update orders set status='DELIVERED', wa_late_at=now() where id='${ids[0]}';
          update orders set status='READY', wa_late_at=now() where id='${ids[1]}'`)
    const cid = await byPhone('5571000002')
    const before = await Promise.all(ids.map(row))
    assert.ok(before.every((o) => o.customer_id === cid))
    assert.equal((await del(owner, cid)).orders, 3)
    const after = await Promise.all(ids.map(row))
    for (let i = 0; i < 3; i++) {
        assert.equal(after[i].customer_id, null)
        assert.deepEqual(strip(after[i]), strip(before[i]), 'el pedido cambió algo más que customer_id')
    }
    assert.equal(after[0].customer_name, 'Con Historia')
    assert.equal(after[0].delivery_address, 'Calle Historia 2')
    assert.ok(after[1].wa_late_at, 'el aviso tardío se conserva')
    assert.equal((await one(service.from('order_items').select('id').in('order_id', ids))).length, 3)
})

test('si vuelve a pedir se crea como cliente nuevo; la venta sin internet con un customer_id viejo sube sin error', async () => {
    const old = (await save(owner, null, 'Fantasma', '5571000003')).id
    await del(owner, old)
    await sale({ customer_name: 'Fantasma', customer_phone: '5571000003', delivery_address: 'Otra 3' })
    const fresh = await byPhone('5571000003')
    assert.notEqual(fresh, old)
    const c = await cust(fresh)
    assert.deepEqual([c.name, c.orders_count, c.customer_addresses.length, c.admin_edited_at], ['Fantasma', 1, 1, null])
    // Venta guardada sin internet que ya traía el id del cliente eliminado.
    await del(owner, fresh)
    const id = uuid(), at = new Date().toISOString()
    const reg = (await one(cashier.from('cash_registers').select('id').eq('business_id', w.A).eq('status', 'open').limit(1).maybeSingle()))?.id
    const { error } = await cashier.rpc('pos_create_order', {
        p_order: { id, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'delivery', created_by: cashier.userId, created_at: at, customer_id: old, customer_name: 'Fantasma', customer_phone: '5571000003', delivery_address: 'Otra 3' },
        p_items: [itemRow(id, w.A, w.soda, 1)], p_payment: null,
    })
    assert.ifError(error)
    assert.equal((await row(id)).customer_id !== old, true)
    void reg
})
