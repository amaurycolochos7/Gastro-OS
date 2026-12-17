// Datos base del Punto de venta (menú, extras, turno abierto, impresión) y su copia en el dispositivo.
// Los usan el POS al abrir y la preparación sin internet (OfflineSupport), que los baja por adelantado
// para que un dispositivo nuevo funcione sin conexión aunque aún no se haya abierto el POS.

import type { SupabaseClient } from '@supabase/supabase-js'
import type { CashRegister, Category, Product, ProductExtra } from '@/lib/types'
import { fetchAutoPrint } from '@/lib/print/client'
import { isTransientError, withTimeout } from './net'
import { baseKey, loadCached, saveCached, syncCustomers } from './pos-cache'

export type PosBaseData = {
    business: { operation_mode: string | null; kitchen_enabled: boolean | null; name: string | null } | null
    register: CashRegister | null
    cats: Category[]
    prods: Product[]
    extras?: ProductExtra[]
    agent: boolean
    /** Impresión encendida (interruptor "Imprimir" del POS) */
    printEnabled?: boolean
    /** Ingredientes que se pueden quitar (los configurados en WhatsApp → bot) y a qué categorías aplican. */
    ingredients?: { list: string[]; categories: string[] }
}

/** Baja de una vez lo que el POS necesita. `transient`: falló por red/servidor (hay que pasar a modo sin conexión). */
export async function fetchPosBase(
    supabase: SupabaseClient,
    p: { bizId: string; branchId: string | null; uid: string },
): Promise<{ data: PosBaseData | null; transient: boolean }> {
    try {
        // Las consultas son independientes: en paralelo (1 viaje en vez de 4 seguidos).
        const [biz, reg, cats, prods, print, ext, wa] = await withTimeout(Promise.all([
            supabase.from('businesses').select('operation_mode, kitchen_enabled, name').eq('id', p.bizId).single(),
            supabase.from('cash_registers').select('*')
                .eq('business_id', p.bizId).eq('branch_id', p.branchId ?? '').eq('opened_by', p.uid).eq('status', 'open')
                .is('deleted_at', null).maybeSingle(),
            supabase.from('categories').select('*').eq('business_id', p.bizId).order('position'),
            supabase.from('products').select('*').eq('business_id', p.bizId).is('deleted_at', null).order('name'),
            fetchAutoPrint(),
            // Extras: si la tabla aún no existe (migración pendiente) la venta sigue sin extras
            supabase.from('product_extras').select('id, business_id, category_id, name, price, position, active')
                .eq('business_id', p.bizId).eq('active', true).is('deleted_at', null).order('position'),
            // Sin ajustes de WhatsApp (o sin la columna) no hay nada que quitar: la venta sigue igual
            supabase.from('wa_settings').select('bot_ingredients, bot_ingredient_category_ids').eq('business_id', p.bizId).maybeSingle(),
        ]), 12_000)
        const failed = [biz, reg, cats, prods].find(r => r.error)
        if (failed) return { data: null, transient: isTransientError(failed.error, failed.status) }
        return {
            transient: false,
            data: {
                business: biz.data, register: reg.data, cats: cats.data || [], prods: prods.data || [],
                extras: (ext.error ? [] : (ext.data || [])).map(x => ({ ...x, price: Number(x.price) })) as ProductExtra[],
                agent: print.agentConfigured, printEnabled: print.enabled,
                ingredients: {
                    list: String(wa.data?.bot_ingredients || '').split(',').map(x => x.trim()).filter(Boolean),
                    categories: (wa.data?.bot_ingredient_category_ids as string[] | null) || [],
                },
            },
        }
    } catch {
        return { data: null, transient: true }
    }
}

/** Clave con la que el POS guarda su copia (negocio + sucursal + usuario). */
export const posBaseStoreKey = (bizId: string, branchId: string | null, uid: string) =>
    baseKey(`${bizId}:${branchId ?? 'sin-sucursal'}`, uid)

/** ¿Ya hay datos del POS guardados en este dispositivo? */
export async function hasPosBase(bizId: string, branchId: string | null, uid: string): Promise<boolean> {
    return !!(await loadCached<PosBaseData>(posBaseStoreKey(bizId, branchId, uid)))
}

/**
 * Baja y guarda el menú, extras, turno y clientes del negocio. Es lo que el POS necesita para vender sin internet.
 * Devuelve si quedó guardado.
 */
export async function warmPosData(
    supabase: SupabaseClient,
    p: { bizId: string; branchId: string | null; uid: string },
): Promise<boolean> {
    const r = await fetchPosBase(supabase, p)
    if (!r.data) return false
    await saveCached(posBaseStoreKey(p.bizId, p.branchId, p.uid), r.data)
    await syncCustomers(supabase, p.bizId, true)
    return true
}
