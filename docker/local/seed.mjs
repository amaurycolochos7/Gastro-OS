// Datos FICTICIOS para el entorno local: dos negocios, sucursales y todos los roles. Contraseña: Demo1234!
// Uso: node docker/local/seed.mjs
import { createClient } from '@supabase/supabase-js'
import { readEnv, psql } from './env.mjs'

const env = readEnv()
export const URL = 'http://127.0.0.1:56321'
export const PASSWORD = 'Demo1234!'
const opts = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(URL, env.SERVICE_ROLE_KEY, opts)

async function user(email) {
    const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
    if (error) throw new Error(`${email}: ${error.message}`)
    return data.user.id
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`
async function ins(table, rows) {
    const { data, error } = await admin.from(table).insert(rows).select()
    if (error) throw new Error(`${table}: ${error.message}`)
    return data
}
async function business(ownerEmail, name, mode) {
    const ownerId = await user(ownerEmail)
    const client = createClient(URL, env.ANON_KEY, opts)
    await client.auth.signInWithPassword({ email: ownerEmail, password: PASSWORD })
    const { data, error } = await client.rpc('create_business_and_owner_membership', { p_name: name, p_type: 'fast_food', p_operation_mode: mode })
    if (error || !data?.success) throw new Error(error?.message || data?.message)
    psql(`update businesses set limits_users=20 where id=${q(data.business_id)};
          update subscriptions set trial_end=now()+interval '3650 days', current_period_end=now()+interval '3650 days' where business_id=${q(data.business_id)};`)
    return { id: data.business_id, ownerId, client }
}

const A = await business('owner@demo.test', 'Demo Restaurante A', 'restaurant')
const B = await business('mostrador@demo.test', 'Demo Mostrador B', 'counter')
const { data: second, error: be } = await A.client.rpc('create_branch', { p_business_id: A.id, p_name: 'Norte', p_print_enabled: false, p_whatsapp_orders: false })
if (be) throw new Error(be.message)
const mainA = (await admin.from('branches').select('id').eq('business_id', A.id).eq('is_default', true).single()).data.id

for (const [email, role, biz, branch] of [
    ['admin@demo.test', 'ADMIN', A.id, null], ['cajero@demo.test', 'CASHIER', A.id, mainA], ['cajero2@demo.test', 'CASHIER', A.id, second],
    ['cocina@demo.test', 'KITCHEN', A.id, mainA], ['inventario@demo.test', 'INVENTORY', A.id, null], ['baja@demo.test', 'CASHIER', A.id, mainA],
    ['cajerob@demo.test', 'CASHIER', B.id, null],
]) await ins('business_memberships', { business_id: biz, user_id: await user(email), role, status: 'active', branch_id: branch })
await user('intruso@demo.test')
const plat = await user('plataforma@demo.test')
psql(`insert into admin_users(user_id,email) values (${q(plat)},'plataforma@demo.test');
      insert into profiles(user_id,accepted_terms_at,accepted_terms_version) select id, now(), 'v2026-02-12' from auth.users
      on conflict (user_id) do update set accepted_terms_at=now(), accepted_terms_version='v2026-02-12';`)

for (const biz of [A, B]) {
    const cats = await ins('categories', ['Hamburguesas', 'Bebidas', 'Extras'].map((name, position) => ({ business_id: biz.id, name, position })))
    const stock = (await ins('inventory_items', { business_id: biz.id, name: 'Refresco 600 ml', unit: 'pz', stock_current: 500, stock_min: 10, track_mode: 'auto' }))[0]
    const prods = [{ name: 'Refresco', price: 30, category_id: cats[1].id, inventory_item_id: stock.id }, { name: 'Horchata', price: 25, category_id: cats[1].id }]
    for (let i = 1; i <= 58; i++) prods.push({ name: `Hamburguesa ${String(i).padStart(2, '0')}`, price: 60 + (i % 10) * 5, category_id: cats[0].id })
    await ins('products', prods.map((p) => ({ business_id: biz.id, active: true, ...p })))
}
console.log('Datos ficticios creados')
