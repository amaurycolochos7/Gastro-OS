// Arma el texto de un aviso de pedido (resumen / listo / en camino) con los datos ACTUALES de la
// orden. Lo usan el worker (envío automático desde wa_outbox) y "Reenviar resumen" del POS.
import type { SupabaseClient } from '@supabase/supabase-js'
import { DEFAULT_TEMPLATES, renderTemplate, type ServiceType, type WaKind } from './templates'
import { customerItemName } from '@/lib/print/item-label'

export type OrderMessage =
    | { ok: true; body: string; phone: string | null; createdAt: string }
    | { ok: false; reason: 'no-order' | 'cancelled' | 'disabled' | 'kind-off' | 'no-items'; message: string; createdAt?: string }

/**
 * @param opts.manual  envío pedido a mano (Reenviar): no respeta el interruptor del aviso
 *                     (sí exige WhatsApp activado en el negocio).
 */
export async function buildOrderMessage(
    db: SupabaseClient, businessId: string, orderId: string, kind: WaKind, opts: { manual?: boolean } = {},
): Promise<OrderMessage> {
    const [{ data: order }, { data: settings }, { data: items }] = await Promise.all([
        db.from('orders')
            .select('id, folio, status, service_type, customer_name, customer_phone, total_snapshot, created_at, branch_id, businesses(name), branches(name)')
            .eq('id', orderId)
            .eq('business_id', businessId)
            .maybeSingle(),
        db.from('wa_settings').select('*').eq('business_id', businessId).maybeSingle(),
        db.from('order_items').select('name_snapshot, quantity, price_snapshot, notes, products(categories(name))').eq('order_id', orderId).eq('business_id', businessId),
    ])

    if (!order) return { ok: false, reason: 'no-order', message: 'La orden ya no existe.' }
    if (order.status === 'CANCELLED') return { ok: false, reason: 'cancelled', message: 'La orden se canceló.', createdAt: order.created_at }
    if (!settings?.enabled) return { ok: false, reason: 'disabled', message: 'WhatsApp apagado en Ajustes.', createdAt: order.created_at }
    if (!opts.manual && !settings[`${kind}_enabled`]) {
        return { ok: false, reason: 'kind-off', message: 'Este aviso está apagado en Ajustes.', createdAt: order.created_at }
    }
    if (kind === 'summary' && (!items || items.length === 0)) {
        return { ok: false, reason: 'no-items', message: 'La orden no tiene productos.', createdAt: order.created_at }
    }

    const list = (items ?? []).map(i => ({
        // "Grande" → "Hamburguesa Grande": que el cliente entienda qué pidió
        name: customerItemName(
            i.name_snapshot as string,
            (i.products as unknown as { categories: { name: string } | null } | null)?.categories?.name ?? null,
        ),
        quantity: Number(i.quantity),
        price: Number(i.price_snapshot),
        notes: i.notes as string | null,
    }))
    const total = order.total_snapshot != null
        ? Number(order.total_snapshot)
        : list.reduce((s, i) => s + i.price * i.quantity, 0)
    const business = order.businesses as unknown as { name: string } | null
    // El nombre de la sucursal solo cuenta si el negocio tiene varias: con una sola basta el del negocio.
    let branchName: string | null = null
    const ownBranch = (order.branches as unknown as { name: string } | null)?.name ?? null
    if (ownBranch) {
        const { count } = await db.from('branches').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('active', true)
        if ((count ?? 0) > 1) branchName = ownBranch
    }
    const template = (settings[`${kind}_template`] as string | null)?.trim() || DEFAULT_TEMPLATES[kind]
    const body = renderTemplate(template, {
        customerName: order.customer_name,
        businessName: business?.name || '',
        branchName,
        folio: order.folio,
        serviceType: (order.service_type as ServiceType) || 'dine_in',
        total,
        items: list,
    })
    return { ok: true, body, phone: order.customer_phone ?? null, createdAt: order.created_at }
}
