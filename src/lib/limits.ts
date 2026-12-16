import { SupabaseClient } from '@supabase/supabase-js'

export type LimitType = 'products' | 'orders_day' | 'users'

export interface LimitResult {
    allowed: boolean
    current: number
    limit: number
}

const LIMIT_LABELS: Record<LimitType, string> = {
    products: 'productos',
    orders_day: 'órdenes por día',
    users: 'miembros del equipo',
}

export function getLimitLabel(type: LimitType): string {
    return LIMIT_LABELS[type]
}

export async function checkLimit(
    supabase: SupabaseClient,
    businessId: string,
    limitType: LimitType
): Promise<LimitResult> {
    // Get the limit from business config
    const { data: business } = await supabase
        .from('businesses')
        .select('limits_products, limits_orders_day, limits_users')
        .eq('id', businessId)
        .single()

    // Si no se pudo leer el negocio (sesión por renovarse, red lenta, error pasajero) NO se bloquea: antes salía
    // «límite 0» y el POS decía que no había plan ni dejaba crear órdenes. El tope real lo aplica la base de datos
    // al guardar (enforce_*_limit), así que dejar pasar aquí no permite excederlo.
    if (!business) return { allowed: true, current: 0, limit: 0 }

    const limitMap: Record<LimitType, number> = {
        products: business.limits_products ?? 100,
        orders_day: business.limits_orders_day ?? 200,
        users: business.limits_users ?? 3,
    }

    const limit = limitMap[limitType]

    // Count current usage
    let current = 0

    if (limitType === 'products') {
        const { count } = await supabase
            .from('products')
            .select('*', { count: 'exact', head: true })
            .eq('business_id', businessId)
            .is('deleted_at', null)
        current = count || 0
    } else if (limitType === 'orders_day') {
        // El mismo «día» que aplica la base: el de México (UTC−6, sin horario de verano desde 2022).
        const mx = new Date(Date.now() - 6 * 3_600_000)
        const today = new Date(Date.UTC(mx.getUTCFullYear(), mx.getUTCMonth(), mx.getUTCDate(), 6))
        const { count } = await supabase
            .from('payments')
            .select('*', { count: 'exact', head: true })
            .eq('business_id', businessId)
            .eq('status', 'paid')
            .gte('paid_at', today.toISOString())
            .is('deleted_at', null)
        current = count || 0
    } else if (limitType === 'users') {
        const { count } = await supabase
            .from('business_memberships')
            .select('*', { count: 'exact', head: true })
            .eq('business_id', businessId)
            .neq('status', 'disabled')
        current = count || 0
    }

    return { allowed: current < limit, current, limit }
}
