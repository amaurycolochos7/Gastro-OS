'use client'

// Cuentas abiertas del POS: carga, cambios sin subir, avisos en vivo (solo se relee lo que cambió)
// y sondeo de respaldo.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { subscribeWithSession } from '@/lib/supabase/realtime'
import { applyOpLocal } from '@/lib/offline/pos-ops'
import { pendingOps } from '@/lib/offline/outbox'
import { isOnline, isTransientError, markOffline, withTimeout } from '@/lib/offline/net'
import { openKey, loadCached, saveCached } from '@/lib/offline/pos-cache'
import { createBatcher, diffStamps, mergeById } from '@/lib/live-orders'
import { openOrdersFilter, toLocalOrder, type OpenOrder, type RealtimeStatus, type ServerOrder } from './model'

// Órdenes + productos + pagos en UNA consulta (embebidos por la FK order_id).
export const ORDER_COLUMNS = 'id, folio, table_number, status, total_snapshot, subtotal_snapshot, discount_amount, discount_reason, created_at, updated_at, service_type, customer_name, customer_phone, dispatched_at, delivery_address, delivery_reference, pay_with, source, wa_changed, wa_changed_at, pickup_point, pickup_notified_at, call_number, tracks_prep, queue_at, prep_started_at, ready_at, discount_percent, order_items(id, name_snapshot, quantity, price_snapshot, notes, product_id, created_at), payments(id, amount, status, deleted_at, method, paid_at, cash_received, reference), order_edits(id, added, removed, created_at)'

export function useOpenOrders({ supabase, businessId, branchId, branchKey, busy }: {
    supabase: SupabaseClient
    businessId: string
    branchId: string | null
    branchKey: string
    /** Con un cobro abierto la lista no se mueve; se aplica al cerrarlo. */
    busy: boolean
}) {
    const [openOrders, setOpenOrders] = useState<OpenOrder[]>([])
    const [loadingOpenOrders, setLoadingOpenOrders] = useState(false)
    const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('connecting')
    const serverOrdersRef = useRef<OpenOrder[] | null>(null)
    // Solo la PRIMERA carga muestra "Cargando...": las recargas reemplazan la lista sin parpadear.
    const loadedRef = useRef(false)
    const reloadPendingRef = useRef(false)
    const busyRef = useRef(busy)
    useEffect(() => { busyRef.current = busy }, [busy])

    const query = useCallback(() => supabase.from('orders').select(ORDER_COLUMNS)
        .eq('business_id', businessId).eq('branch_id', branchId ?? '')
        .or(openOrdersFilter()).is('deleted_at', null)
        .order('created_at', { ascending: false }), [supabase, businessId, branchId])

    /** Lo último del servidor + los cambios hechos aquí que aún no se suben (en orden). */
    const recompute = useCallback(async () => {
        if (!businessId) return
        const ops = await pendingOps(businessId)
        const next = ops.reduce(applyOpLocal, serverOrdersRef.current || [])
        setOpenOrders((prev) => {
            // Las cuentas que no cambiaron conservan su objeto: su tarjeta no se redibuja.
            const old = new Map(prev.map((o) => [o.id, o] as const))
            return next.map((o) => { const p = old.get(o.id); return p && JSON.stringify(p) === JSON.stringify(o) ? p : o })
        })
    }, [businessId])

    const keep = useCallback(async (server: OpenOrder[]) => {
        serverOrdersRef.current = server
        void saveCached(openKey(`${businessId}:${branchKey}`), server)
        await recompute()
    }, [businessId, branchKey, recompute])

    const loadOpenOrders = useCallback(async () => {
        if (!businessId) return
        if (!loadedRef.current) setLoadingOpenOrders(true)
        let server: OpenOrder[] | null = null
        if (isOnline()) {
            try {
                const { data, error, status } = await withTimeout(query(), 12_000)
                if (!error && data) server = (data as unknown as ServerOrder[]).map(toLocalOrder)
                else if (isTransientError(error, status)) markOffline()
            } catch {
                markOffline()
            }
        }
        if (server) await keep(server)
        else {
            if (!serverOrdersRef.current) serverOrdersRef.current = (await loadCached<OpenOrder[]>(openKey(`${businessId}:${branchKey}`))) || []
            await recompute()
        }
        loadedRef.current = true
        setLoadingOpenOrders(false)
    }, [businessId, branchKey, query, keep, recompute])

    /** Relee solo esas órdenes (las que ya no están abiertas salen de la lista). */
    const refreshOrders = useCallback(async (ids: string[]) => {
        if (!ids.length) return
        if (!serverOrdersRef.current || !isOnline()) { await loadOpenOrders(); return }
        try {
            const { data, error } = await withTimeout(query().in('id', ids), 12_000)
            if (error || !data) return
            await keep(mergeById(serverOrdersRef.current, ids, (data as unknown as ServerOrder[]).map(toLocalOrder), true))
        } catch { /* sin red: el respaldo recarga todo */ }
    }, [loadOpenOrders, query, keep])

    /** Tras reconectar: pregunta solo ids y fechas y trae lo que cambió mientras no había canal. */
    const catchUp = useCallback(async () => {
        if (!businessId || !isOnline()) return
        const have = serverOrdersRef.current
        if (!have) return
        try {
            const { data, error } = await withTimeout(supabase.from('orders').select('id, updated_at')
                .eq('business_id', businessId).eq('branch_id', branchId ?? '')
                .or(openOrdersFilter()).is('deleted_at', null), 12_000)
            if (error || !data) return
            const { changed, removed } = diffStamps(have, data)
            if (!changed.length && !removed.length) return
            if (removed.length) serverOrdersRef.current = have.filter((o) => removed.indexOf(o.id) < 0)
            if (changed.length) await refreshOrders(changed)
            else await keep(serverOrdersRef.current || [])
        } catch { /* se reintenta en la siguiente reconexión */ }
    }, [businessId, branchId, supabase, refreshOrders, keep])

    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga de datos al montar o al cerrar el cobro
    useEffect(() => { if (businessId) void loadOpenOrders() }, [businessId, loadOpenOrders])

    useEffect(() => {
        if (!busy && reloadPendingRef.current) {
            reloadPendingRef.current = false
            // eslint-disable-next-line react-hooks/set-state-in-effect -- carga de datos al montar o al cerrar el cobro
            void loadOpenOrders()
        }
    }, [busy, loadOpenOrders])

    useEffect(() => {
        if (!businessId || !branchId) return
        const batch = createBatcher((ids) => {
            if (busyRef.current) { reloadPendingRef.current = true; return }
            void refreshOrders(ids)
        })
        const filter = `branch_id=eq.${branchId}`
        const onOrder = (p: { new: unknown }) => batch.add((p.new as { id: string }).id)
        const channel = supabase
            .channel('pos-open-orders')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders', filter }, onOrder)
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter }, onOrder)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'payments', filter }, (p) => batch.add((p.new as { order_id: string }).order_id))
        const close = subscribeWithSession(supabase, channel, (status) => {
            if (status === 'SUBSCRIBED') { setRealtimeStatus('live'); void catchUp() }
            else if (status === 'CHANNEL_ERROR') setRealtimeStatus('error')
            else setRealtimeStatus('connecting')
        })
        const onVisible = () => { if (document.visibilityState === 'visible') void catchUp() }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
            close()
            batch.stop()
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [businessId, branchId, supabase, refreshOrders, catchUp])

    // Sondeo de respaldo si el canal falla.
    useEffect(() => {
        if (realtimeStatus !== 'error') return
        const t = setInterval(() => {
            if (busyRef.current) { reloadPendingRef.current = true; return }
            void loadOpenOrders()
        }, 10_000)
        return () => clearInterval(t)
    }, [realtimeStatus, loadOpenOrders])

    const markWaSeen = useCallback((order: OpenOrder) => {
        if (!order.wa_changed) return
        if (serverOrdersRef.current) serverOrdersRef.current = serverOrdersRef.current.map((o) => (o.id === order.id ? { ...o, wa_changed: false } : o))
        setOpenOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, wa_changed: false } : o)))
        void supabase.from('orders').update({ wa_changed: false }).eq('id', order.id).then(() => undefined)
    }, [supabase])

    return { openOrders, setOpenOrders, loadingOpenOrders, loadOpenOrders, realtimeStatus, markWaSeen }
}
