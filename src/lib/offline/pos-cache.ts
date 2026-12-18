// Copias locales que necesita el POS para funcionar sin internet: menú, caja, cuentas abiertas
// y clientes frecuentes (con sus direcciones), por negocio.

import type { SupabaseClient } from '@supabase/supabase-js'
import { kvGet, kvSet } from './store'
import { ADDRESS_COLUMNS, type SavedAddress } from '@/lib/customers'
import { withTimeout } from './net'

export interface CachedCustomer {
    id: string
    name: string | null
    phone: string | null
    orders_count: number
    last_order_at?: string | null
    customer_addresses: SavedAddress[] | null
}

const CUSTOMERS_EVERY_MS = 5 * 60_000
const CUSTOMERS_MAX = 5000

export const baseKey = (biz: string, uid: string) => `pos:base:${biz}:${uid}`
export const openKey = (biz: string) => `pos:open:${biz}`
const customersKey = (biz: string) => `pos:customers:${biz}`
const folioKey = (biz: string) => `pos:folio:${biz}`

export function loadCached<T>(key: string): Promise<T | null> {
    return kvGet<T>(key)
}

export function saveCached(key: string, value: unknown): Promise<void> {
    return kvSet(key, value)
}

/** Folio provisional para órdenes hechas sin internet (el real lo pone el servidor al subirla). */
export async function nextLocalFolio(biz: string): Promise<string> {
    const n = ((await kvGet<number>(folioKey(biz))) || 0) + 1
    await kvSet(folioKey(biz), n)
    return `SIN-RED-${String(n).padStart(3, '0')}`
}

let lastCustomersSync = 0

/** Baja (como máximo cada 5 min) todos los clientes del negocio con sus direcciones. */
export async function syncCustomers(supabase: SupabaseClient, biz: string, force = false): Promise<void> {
    if (!force && Date.now() - lastCustomersSync < CUSTOMERS_EVERY_MS) return
    lastCustomersSync = Date.now()
    try {
        const { data, error } = await withTimeout(
            supabase.from('customers')
                .select(`id, name, phone, orders_count, last_order_at, customer_addresses(${ADDRESS_COLUMNS})`)
                .eq('business_id', biz)
                .order('last_order_at', { ascending: false })
                .limit(CUSTOMERS_MAX),
            20_000,
        )
        if (error || !data) { lastCustomersSync = 0; return }
        await kvSet(customersKey(biz), data)
    } catch {
        lastCustomersSync = 0
    }
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Búsqueda en la copia local (mismo criterio que en el servidor: nombre contiene / teléfono contiene). */
export async function searchCustomersLocal(biz: string, by: 'name' | 'phone', term: string, limit = 6): Promise<CachedCustomer[]> {
    const list = (await kvGet<CachedCustomer[]>(customersKey(biz))) || []
    const t = by === 'name' ? fold(term.trim()) : term.replace(/\D/g, '')
    if (!t) return []
    const out: CachedCustomer[] = []
    for (const c of list) {
        const hit = by === 'name' ? fold(c.name || '').indexOf(t) >= 0 : (c.phone || '').indexOf(t) >= 0
        if (hit) { out.push(c); if (out.length >= limit) break }
    }
    return out
}

/** Un pedido hecho sin internet también "aprende" al cliente, para encontrarlo en el siguiente. */
export async function rememberCustomerLocal(biz: string, c: { name: string | null; phone: string | null; address: string | null; reference: string | null }): Promise<void> {
    if (!c.name && !c.phone) return
    const list = (await kvGet<CachedCustomer[]>(customersKey(biz))) || []
    const now = new Date().toISOString()
    const idx = list.findIndex((x) => (c.phone && x.phone === c.phone) || (!c.phone && c.name && !x.phone && fold(x.name || '') === fold(c.name)))
    const cur: CachedCustomer = idx >= 0 ? { ...list[idx] } : { id: `local-${Date.now()}`, name: c.name, phone: c.phone, orders_count: 0, customer_addresses: [] }
    cur.name = c.name || cur.name
    cur.orders_count = (cur.orders_count || 0) + 1
    cur.last_order_at = now
    if (c.address) {
        const prev = (cur.customer_addresses || []).find((a) => fold(a.address) === fold(c.address as string))
        const addrs = (cur.customer_addresses || []).filter((a) => a !== prev)
        // Lo que escribió el negocio no se cambia con un pedido (igual que en la base).
        const first: SavedAddress = prev && prev.admin_edited_at
            ? { ...prev, last_used_at: now }
            : { ...prev, address: c.address, reference: c.reference || prev?.reference || null, last_used_at: now }
        cur.customer_addresses = [first].concat(addrs)
    }
    const next = idx >= 0 ? list.filter((_, i) => i !== idx) : list
    await kvSet(customersKey(biz), [cur].concat(next))
}
