import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { as, anon, denied, one, service, uuid, world, register, makeOrder, itemRow, payRow, order } from './helpers.mjs'

let w
before(async () => { w = await world() })

test('R1 un extraño no puede darse de alta en un negocio', async () => {
    const c = await as('intruso')
    await denied(c.from('business_memberships').insert({ business_id: w.A, user_id: c.userId, role: 'ADMIN', status: 'active' }).select(), 'alta propia')
    await service.from('business_memberships').delete().eq('user_id', c.userId)
})

test('R1 un empleado desactivado pierde el acceso', async () => {
    const c = await as('baja')
    await service.from('business_memberships').update({ status: 'disabled' }).eq('user_id', c.userId)
    const rows = await one(c.from('products').select('id').eq('business_id', w.A))
    await service.from('business_memberships').update({ status: 'active' }).eq('user_id', c.userId)
    assert.equal(rows.length, 0, 'un desactivado sigue leyendo el catálogo')
})

test('R2 sin sesión no se leen ni alteran los folios', async () => {
    await denied(anon.from('folio_sequences').select(), 'lectura anónima de folios')
    await denied(anon.from('folio_sequences').update({ last_folio: 0 }).eq('business_id', w.A).select(), 'escritura anónima de folios')
})

test('R2 no se piden folios de otro negocio', async () => {
    const c = await as('mostrador')
    const { data, error } = await c.rpc('get_next_folio', { p_business_id: w.A })
    assert.ok(error, `entregó ${data}`)
})

test('aislamiento: otro negocio no lee ni escribe', async () => {
    const c = await as('mostrador')
    assert.equal((await one(c.from('products').select('id').eq('business_id', w.A))).length, 0)
    await denied(c.from('products').update({ price: 1 }).eq('id', w.soda.id).select(), 'precio ajeno')
    const { data, error } = await c.rpc('get_subscription_status', { p_business_id: w.A })
    assert.ok(error || !data?.has_subscription, 've la suscripción de otro negocio')
})

test('aislamiento: el cajero de otra sucursal no ve las órdenes', async () => {
    const c = await as('cajero')
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    const other = await as('cajero2')
    assert.equal((await one(other.from('orders').select('id').eq('id', o.id))).length, 0)
})

test('R3 un cajero no cambia límites, permisos ni precios', async () => {
    const c = await as('cajero')
    await denied(c.from('businesses').update({ limits_users: 999 }).eq('id', w.A).select(), 'límites del plan')
    await denied(c.from('businesses').update({ permission_overrides: { 'payment:refund': ['CASHIER'] } }).eq('id', w.A).select(), 'permisos')
    await denied(c.from('products').update({ price: 1 }).eq('id', w.soda.id).select(), 'precio')
})

test('R3 cocina no cobra y nadie borra órdenes', async () => {
    const c = await as('cajero')
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    const k = await as('cocina')
    const reg = await register(c, w.A, w.mainA)
    await denied(k.from('payments').insert(payRow(k, w.A, o.id, reg, o.total)).select(), 'cocina cobra')
    await denied(k.from('orders').update({ total_snapshot: 0, discount_amount: 25 }).eq('id', o.id).gt('total_snapshot', 0).select().then((r) => ({ ...r, data: r.data?.filter((x) => Number(x.total_snapshot) === 0) })), 'cocina cambia importes')
    await denied(c.from('orders').delete().eq('id', o.id).select(), 'borrar orden')
})

test('R4 un cajero sin permiso no cancela por la API', async () => {
    const c = await as('cajero')
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    await c.from('orders').update({ status: 'CANCELLED', cancel_reason: 'x' }).eq('id', o.id)
    assert.equal((await order(o.id)).status, 'OPEN')
})

test('R4 un cajero sin permiso no descuenta', async () => {
    await service.from('businesses').update({ permission_overrides: {} }).eq('id', w.A)
    const c = await as('cajero')
    const id = uuid()
    await denied(c.from('orders').insert({ id, folio: `T-${id.slice(0, 8)}`, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'dine_in', subtotal_snapshot: 25, discount_amount: 24, total_snapshot: 1, created_by: c.userId }).select(), 'descuento sin permiso')
})

test('R5 no se vende por debajo del precio de carta', async () => {
    const c = await as('cajero')
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    await denied(c.from('order_items').insert(itemRow(o.id, w.A, w.soda, 1, 1)).select(), 'refresco a $1')
})

test('R5 el total lo calcula la base', async () => {
    const c = await as('cajero')
    const id = uuid()
    await one(c.from('orders').insert({ id, folio: `T-${id.slice(0, 8)}`, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'dine_in', subtotal_snapshot: 1, total_snapshot: 1, created_by: c.userId }))
    await one(c.from('order_items').insert(itemRow(id, w.A, w.soda, 2)))
    assert.equal(Number((await order(id)).total_snapshot), 60)
})

test('R5 no se cobra de más ni dos veces (concurrencia)', async () => {
    const c = await as('cajero')
    const reg = await register(c, w.A, w.mainA)
    const o = await makeOrder(c, w.A, w.mainA, [w.horchata])
    const [a, b] = await Promise.all([c.from('payments').insert(payRow(c, w.A, o.id, reg, 25)).select(), c.from('payments').insert(payRow(c, w.A, o.id, reg, 25)).select()])
    assert.equal([a, b].filter((r) => !r.error).length, 1, 'se aceptaron dos cobros completos')
})

test('sin sesión no se ven filas (Realtime conserva SELECT para anon, RLS no entrega nada)', async () => {
    for (const t of ['orders', 'payments', 'wa_orders']) {
        const { data, error } = await anon.from(t).select('id').limit(5)
        assert.ifError(error)   // un error aquí detiene los avisos en vivo de todos
        assert.equal(data.length, 0, t)
    }
})
