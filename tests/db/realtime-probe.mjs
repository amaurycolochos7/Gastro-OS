// Comprobación manual: ¿llegan los cambios de órdenes por Realtime a cocina? (stack local)
import { as, one, uuid, world, itemRow } from './helpers.mjs'
const w = await world()
const k = await as('cocina'), c = await as('cajero')
const got = []
const { data: { session } } = await k.auth.getSession()
await k.realtime.setAuth(session.access_token)
await new Promise((res, rej) => {
    k.channel('probe').on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `branch_id=eq.${w.mainA}` }, (p) => got.push(p.eventType))
        .subscribe((s) => { if (s === 'SUBSCRIBED') res(); if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') rej(new Error(s)) })
})
await new Promise((r) => setTimeout(r, 2000))
const id = uuid()
await one(c.rpc('pos_create_order', { p_order: { id, business_id: w.A, branch_id: w.mainA, status: 'OPEN', service_type: 'dine_in', created_by: c.userId }, p_items: [itemRow(id, w.A, w.horchata)], p_payment: null }))
await new Promise((r) => setTimeout(r, 6000))
console.log('eventos:', got)
process.exit(got.includes('INSERT') ? 0 : 1)
