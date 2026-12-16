// Empleado desactivado: ningún acceso, tampoco con la sesión que ya tenía abierta; reactivar lo devuelve.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { as, one, denied, service, uuid, world, register, makeOrder, itemRow, payRow } from './helpers.mjs'

let w, c, reg, order
const set = (status) => one(service.from('business_memberships').update({ status, disabled_reason: status === 'disabled' ? 'removed_by_owner' : null }).eq('user_id', c.userId))
before(async () => {
    w = await world(); c = await as('baja')
    await set('active')
    reg = await register(c, w.A, w.mainA)
    order = await makeOrder(c, w.A, w.mainA, [w.horchata])
    await set('disabled')                       // la sesión sigue abierta
})
after(() => set('active'))

test('desactivado: la base dice por qué', async () => {
    assert.equal(await one(c.rpc('my_access_status')), 'disabled')
})
test('desactivado: no lee nada del negocio', async () => {
    for (const t of ['businesses', 'branches', 'products', 'categories', 'orders', 'order_items', 'payments', 'cash_registers', 'cash_movements',
        'inventory_items', 'inventory_movements', 'customers', 'subscriptions', 'audit_logs', 'staff_meals', 'wa_settings', 'product_extras']) {
        const { data } = await c.from(t).select('*').limit(3)
        assert.equal((data || []).length, 0, t)
    }
})
test('desactivado: no escribe ni ejecuta funciones', async () => {
    await denied(c.from('orders').update({ status: 'READY' }).eq('id', order.id).select(), 'avanzar orden')
    await denied(c.from('order_items').insert(itemRow(order.id, w.A, w.soda)).select(), 'agregar producto')
    await denied(c.from('payments').insert(payRow(c, w.A, order.id, reg, 25)).select(), 'cobrar')
    await denied(c.rpc('get_next_folio', { p_business_id: w.A }), 'folio')
    await denied(c.rpc('get_subscription_status', { p_business_id: w.A }), 'suscripción')
    await denied(c.rpc('get_cash_register_summary', { p_cash_register_id: reg }), 'resumen de caja')
    await denied(c.rpc('close_cash_register', { p_cash_register_id: reg, p_counted_cash: 500, p_keep_float_amount: 0 }), 'cerrar caja')
    await denied(c.rpc('apply_inventory_movement', { p_item_id: w.soda.inventory_item_id, p_business_id: w.A, p_type: 'auto_sale', p_delta: -100, p_reason: 'x', p_actor_user_id: c.userId }), 'inventario')
    const id = uuid()
    await denied(c.rpc('pos_create_order', { p_order: { id, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'dine_in', created_by: c.userId }, p_items: [itemRow(id, w.A, w.horchata)], p_payment: null }), 'venta')
})
test('desactivado: tampoco puede abrirse un negocio nuevo', async () => {
    const before = (await one(service.from('businesses').select('id'))).length
    const { data, error } = await c.rpc('create_business_and_owner_membership', { p_name: 'Escape', p_type: 'other', p_operation_mode: 'counter' })
    assert.ok(error || data?.success === false, 'creó un negocio')
    assert.equal((await one(service.from('businesses').select('id'))).length, before)
})
test('reactivado: recupera su acceso con la misma sesión', async () => {
    await set('active')
    assert.equal(await one(c.rpc('my_access_status')), 'active')
    assert.ok((await one(c.from('products').select('id').eq('business_id', w.A))).length > 0)
    await one(c.from('payments').insert(payRow(c, w.A, order.id, reg, 25)))
})
