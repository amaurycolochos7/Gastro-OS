'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { subscribeWithSession } from '@/lib/supabase/realtime'
import { Order, OrderItem, OrderStatus } from '@/lib/types'
import { STATUS_LABELS, getNextStates } from '@/domain/orders/state-machine'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Icon } from '@/components/ui/Icon'
import { StatusIndicator, LoadingState, EmptyState, ErrorState, InlineAlert, Badge } from '@/components/ui/Feedback'
import { useToast } from '@/components/ui/Toast'
import { SegmentedControl } from '@/components/ui/Field'
import { createBatcher, diffStamps, mergeById } from '@/lib/live-orders'

interface OrderWithItems extends Order {
    order_items: OrderItem[]
    order_edits?: { removed: { name: string; quantity: number }[] }[] | null
}

type RealtimeStatus = 'live' | 'connecting' | 'error'

const CONNECTION: Record<RealtimeStatus, { tone: 'ok' | 'warn' | 'error'; label: string }> = {
    live: { tone: 'ok', label: 'En vivo' },
    connecting: { tone: 'warn', label: 'Reconectando…' },
    error: { tone: 'error', label: 'Actualizando cada 10 s' },
}

/** Texto de la acción principal según el estado al que se pasa (misma transición que antes). */
const ACTION_LABEL: Partial<Record<OrderStatus, string>> = {
    IN_PREP: 'Empezar a preparar',
    READY: 'Marcar como lista',
    DELIVERED: 'Marcar entregada',
}

/** Columnas del tablero, en el orden en que avanza una comanda. */
const LANES = [
    { status: 'OPEN', label: 'Nuevas' },
    { status: 'IN_PREP', label: 'Preparando' },
    { status: 'READY', label: 'Listas' },
] as const
type Lane = typeof LANES[number]['status']

const SERVICE_LABEL: Record<string, string> = { dine_in: 'Aquí', takeaway: 'Para llevar', delivery: 'Domicilio' }

type AudioCtx = AudioContext

/**
 * AudioContext compatible con Safari 12 (iPad mini 2): usa `webkitAudioContext`
 * si hace falta y nunca lanza. Sin audio disponible → null (la cocina sigue).
 */
function createAudioContext(): AudioCtx | null {
    try {
        const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
        const Ctor = w.AudioContext || w.webkitAudioContext
        return Ctor ? new Ctor() : null
    } catch {
        return null
    }
}

function resumeAudio(ctx: AudioCtx | null, done: (ok: boolean) => void) {
    if (!ctx) { done(false); return }
    try {
        if (ctx.state !== 'suspended') { done(ctx.state === 'running'); return }
        const r = ctx.resume ? (ctx.resume() as Promise<void> | undefined) : undefined
        if (r && typeof r.then === 'function') r.then(() => done(true), () => done(false))
        else done(true)
    } catch {
        done(false)
    }
}

export default function KitchenPage() {
    const { businessId, branchId } = useBusiness()
    const [orders, setOrders] = useState<OrderWithItems[]>([])
    const [loading, setLoading] = useState(true)
    const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('connecting')
    const [sound, setSound] = useState<'off' | 'on' | 'unavailable'>('off')
    const [newOrderIds, setNewOrderIds] = useState<Set<string>>(new Set())
    const [busyId, setBusyId] = useState<string | null>(null)
    const [now, setNow] = useState(() => Date.now())
    // Teléfono: se ve una columna a la vez
    const [lane, setLane] = useState<Lane>('OPEN')

    const [loadError, setLoadError] = useState(false)
    const toast = useToast()

    const supabase = createClient()
    /** Última marca de "productos agregados" vista por comanda: si cambia, vuelve a sonar. */
    const addedRef = useRef<Map<string, string | null> | null>(null)
    const announceRef = useRef<(id: string) => void>(() => undefined)

    const listRef = useRef<OrderWithItems[] | null>(null)
    const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
    const audioCtxRef = useRef<AudioCtx | null>(null)

    // ── Carga de órdenes ──
    const query = useCallback(() => supabase
        .from('orders')
        .select('*, order_items(*), order_edits(removed, created_at)')
        .eq('business_id', businessId ?? '')
        .eq('branch_id', branchId ?? '')
        .in('status', ['OPEN', 'IN_PREP', 'READY'])
        .is('deleted_at', null)
        .order('created_at', { ascending: true }), [businessId, branchId, supabase])

    const apply = useCallback((data: OrderWithItems[]) => {
        const seen = addedRef.current
        const next = new Map<string, string | null>()
        for (const o of data) {
            next.set(o.id, o.items_added_at ?? null)
            if (seen && o.items_added_at && seen.has(o.id) && seen.get(o.id) !== o.items_added_at) announceRef.current(o.id)
        }
        addedRef.current = next
        listRef.current = data
        setOrders(data)
    }, [])

    const loadOrders = useCallback(async () => {
        if (!businessId) return
        const { data, error } = await query()
        setLoading(false)
        // Sin respuesta se conservan las comandas en pantalla: nunca se muestra "todo al día" por un fallo.
        if (error || !data) { setLoadError(true); return }
        setLoadError(false)
        apply(data as OrderWithItems[])
    }, [businessId, query, apply])

    /** Un aviso en vivo relee solo esas comandas. */
    const refreshOrders = useCallback(async (ids: string[]) => {
        if (!listRef.current) { await loadOrders(); return }
        const { data, error } = await query().in('id', ids)
        if (error || !data) { setLoadError(true); return }
        setLoadError(false)
        apply(mergeById(listRef.current, ids, data as OrderWithItems[], false))
    }, [loadOrders, query, apply])

    /** Al unirse al canal o volver del reposo: compara fechas y trae solo lo que cambió. */
    const catchUp = useCallback(async () => {
        const have = listRef.current
        if (!businessId || !have) return
        const { data, error } = await supabase.from('orders').select('id, updated_at')
            .eq('business_id', businessId).eq('branch_id', branchId ?? '')
            .in('status', ['OPEN', 'IN_PREP', 'READY']).is('deleted_at', null)
        if (error || !data) { setLoadError(true); return }
        const { changed, removed } = diffStamps(have, data)
        if (changed.length) await refreshOrders(changed.concat(removed))
        else if (removed.length) apply(have.filter((o) => removed.indexOf(o.id) < 0))
        setLoadError(false)
    }, [businessId, branchId, supabase, refreshOrders, apply])

    // ── Audio: se activa con la primera interacción (regla de los navegadores) ──
    const enableSound = useCallback(() => {
        if (!audioCtxRef.current) audioCtxRef.current = createAudioContext()
        if (!audioCtxRef.current) { setSound('unavailable'); return }
        resumeAudio(audioCtxRef.current, (ok) => setSound(ok ? 'on' : 'off'))
    }, [])

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- intento inicial de activar el audio
        enableSound()
        const unlock = () => {
            enableSound()
            document.removeEventListener('click', unlock)
            document.removeEventListener('touchstart', unlock)
            document.removeEventListener('keydown', unlock)
        }
        document.addEventListener('click', unlock)
        document.addEventListener('touchstart', unlock)
        document.addEventListener('keydown', unlock)
        return () => {
            document.removeEventListener('click', unlock)
            document.removeEventListener('touchstart', unlock)
            document.removeEventListener('keydown', unlock)
        }
    }, [enableSound])

    const playBeep = useCallback(() => {
        const ctx = audioCtxRef.current
        if (!ctx) return
        try {
            if (ctx.state === 'suspended') resumeAudio(ctx, () => { })
            if (ctx.state !== 'running') return
            const beep = (freq: number, delay: number) => {
                setTimeout(() => {
                    try {
                        const osc = ctx.createOscillator()
                        const gain = ctx.createGain()
                        osc.connect(gain)
                        gain.connect(ctx.destination)
                        osc.frequency.value = freq
                        osc.type = 'sine'
                        gain.gain.value = 0.3
                        osc.start()
                        setTimeout(() => { try { osc.stop() } catch { /* ya detenido */ } }, 200)
                    } catch { /* el audio nunca bloquea las comandas */ }
                }, delay)
            }
            beep(800, 0)
            beep(1000, 300)
        } catch (e) {
            console.warn('[Cocina] Audio no disponible:', e)
        }
    }, [])

    const handleNewOrder = useCallback((id: string) => {
        setNewOrderIds(prev => new Set(prev).add(id))
        playBeep()
        setTimeout(() => {
            setNewOrderIds(prev => {
                const next = new Set(prev)
                next.delete(id)
                return next
            })
        }, 4000)
    }, [playBeep])

    useEffect(() => { announceRef.current = handleNewOrder }, [handleNewOrder])

    // Un iPad que vuelve del reposo pudo perder avisos: se pone al día al volver y al recuperar la red.
    useEffect(() => {
        const refresh = () => { if (document.visibilityState === 'visible') void (listRef.current ? catchUp() : loadOrders()) }
        document.addEventListener('visibilitychange', refresh)
        window.addEventListener('online', refresh)
        return () => {
            document.removeEventListener('visibilitychange', refresh)
            window.removeEventListener('online', refresh)
        }
    }, [catchUp, loadOrders])

    // ── Realtime + respaldo por sondeo ──
    useEffect(() => {
        if (!businessId) return

        // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
        loadOrders()

        const batch = createBatcher((ids) => { void refreshOrders(ids) })
        const filter = `branch_id=eq.${branchId}`
        const channel = supabase
            .channel('kitchen-orders')
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders', filter }, (payload) => {
                handleNewOrder(payload.new.id as string)
                batch.add(payload.new.id as string)
            })
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'orders', filter }, (payload) => batch.add(payload.new.id as string))

        const close = subscribeWithSession(supabase, channel, (status) => {
            if (status === 'SUBSCRIBED') { setRealtimeStatus('live'); void catchUp() }
            else if (status === 'CHANNEL_ERROR') setRealtimeStatus('error')
            else setRealtimeStatus('connecting')
        })

        return () => {
            close()
            batch.stop()
            if (pollingIntervalRef.current) clearInterval(pollingIntervalRef.current)
        }
    }, [businessId, branchId, loadOrders, refreshOrders, catchUp, handleNewOrder, supabase])

    useEffect(() => {
        if (realtimeStatus === 'error') {
            pollingIntervalRef.current = setInterval(loadOrders, 10000)
        } else if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current)
            pollingIntervalRef.current = null
        }
        return () => {
            if (pollingIntervalRef.current) {
                clearInterval(pollingIntervalRef.current)
                pollingIntervalRef.current = null
            }
        }
    }, [realtimeStatus, loadOrders])

    // Tiempos transcurridos: se refrescan cada 30 s.
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30000)
        return () => clearInterval(t)
    }, [])

    // ── Cambio de estado: solo si la comanda sigue como se ve en pantalla ──
    const updateStatus = async (orderId: string, from: OrderStatus, to: OrderStatus) => {
        setBusyId(orderId)
        const { data, error } = await supabase
            .from('orders')
            .update({ status: to })
            .eq('id', orderId)
            .eq('status', from)
            .select('id')
        if (error) toast.error('No se pudo actualizar la comanda. Revisa la conexión e inténtalo de nuevo.')
        else if (!data?.length) toast.warning('Esa comanda ya había cambiado. Se actualizó la pantalla.')
        await loadOrders()
        setBusyId(null)
    }

    const minutesSince = (date: string) => Math.max(0, Math.floor((now - new Date(date).getTime()) / 60000))
    const formatElapsed = (mins: number) => (mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`)

    if (loading) return <LoadingState label="Cargando comandas…" />

    const counts = {
        OPEN: orders.filter(o => o.status === 'OPEN').length,
        IN_PREP: orders.filter(o => o.status === 'IN_PREP').length,
        READY: orders.filter(o => o.status === 'READY').length,
    }
    const conn = CONNECTION[realtimeStatus]

    if (loadError && orders.length === 0) return <ErrorState title="No se pudieron cargar las comandas" onRetry={loadOrders} />

    return (
        <div className="kds">
            <header className="kds__bar">
                <div className="kds__title-row">
                    <h1 className="kds__title">Cocina</h1>
                    <StatusIndicator tone={conn.tone} label={conn.label} pulse={realtimeStatus === 'connecting'} />
                </div>
                <button
                    type="button"
                    className={`ui-btn ui-btn--sm ${sound === 'on' ? '' : sound === 'unavailable' ? '' : 'ui-btn--tinted'}`}
                    onClick={enableSound}
                    disabled={sound === 'unavailable' || sound === 'on'}
                    aria-live="polite"
                >
                    <Icon name={sound === 'on' ? 'volume' : 'volumeOff'} size={16} />
                    {sound === 'on' ? 'Sonido activo' : sound === 'unavailable' ? 'Sin sonido en este equipo' : 'Activar sonido'}
                </button>
            </header>

            <div className="kds__tabs">
                <SegmentedControl<Lane> label="Estado de las comandas" value={lane} onChange={setLane}
                    options={LANES.map((l) => ({ value: l.status, label: `${l.label} ${counts[l.status]}` }))} />
            </div>

            <div className="kds__board">
                {loadError && <InlineAlert tone="warning" title="Sin actualizar">Las comandas en pantalla pueden estar atrasadas.</InlineAlert>}
                {orders.length === 0 ? (
                    <EmptyState icon="checkCircle" title="Todo al día" description="Las comandas nuevas aparecerán aquí al instante." />
                ) : (
                    <div className="kds__lanes">
                        {LANES.map((l) => (
                            <section key={l.status} className={`kds__lane${lane === l.status ? ' is-active' : ''}`} aria-label={l.label}>
                                <h2 className="kds__lane-title"><span>{l.label}</span><span className="tabular">{counts[l.status]}</span></h2>
                                {counts[l.status] === 0 && <p className="kds__lane-empty">Sin comandas</p>}
                                {orders.filter((o) => o.status === l.status).map(order => {
                            const primaryAction = getNextStates(order.status)[0]
                            const mins = minutesSince(order.created_at)
                            const priority = order.status === 'READY' ? 'ready' : mins >= 20 ? 'late' : mins >= 10 ? 'warn' : 'ok'
                            const who = order.table_number || (order as Order & { customer_name?: string | null }).customer_name
                            return (
                                <article
                                    key={order.id}
                                    className={`kds-ticket kds-ticket--${order.status.toLowerCase()} ${newOrderIds.has(order.id) ? 'is-new' : ''}`}
                                    aria-label={`Comanda ${order.folio}`}
                                >
                                    <div className="kds-ticket__head">
                                        <div className="kds-ticket__id">
                                            <span className="kds-ticket__folio">#{order.folio}</span>
                                            {who && <span className="kds-ticket__who">{who}</span>}
                                        </div>
                                        <span className={`kds-ticket__time kds-ticket__time--${priority}`}>
                                            <Icon name="clock" size={16} />
                                            {formatElapsed(mins)}
                                        </span>
                                    </div>
                                    <div className="kds-ticket__meta">
                                        <span className={`kds-ticket__status kds-ticket__status--${order.status.toLowerCase()}`}>{STATUS_LABELS[order.status]}</span>
                                        <span>{SERVICE_LABEL[order.service_type] || ''}</span>
                                    </div>
                                    <ul className="kds-ticket__items">
                                        {order.order_items.map(item => {
                                            const added = !!(order.items_added_at && item.created_at && item.created_at >= order.items_added_at)
                                            return (
                                            <li key={item.id} className={`kds-ticket__item${added ? ' kds-ticket__item--added' : ''}`}>
                                                <span className="kds-ticket__qty">{item.quantity}</span>
                                                <span className="kds-ticket__name">
                                                    {item.name_snapshot}
                                                    {added && <Badge tone="warning">Nuevo</Badge>}
                                                    {item.notes && <span className="kds-ticket__note">{item.notes}</span>}
                                                </span>
                                            </li>
                                            )
                                        })}
                                        {(order.order_edits || []).map((e, i) => e.removed.map((r, k) => (
                                            <li key={`${i}-${k}`} className="kds-ticket__item kds-ticket__item--removed">
                                                <span className="kds-ticket__qty">{r.quantity}</span>
                                                <span className="kds-ticket__name">Ya no: <s>{r.name}</s></span>
                                            </li>
                                        )))}
                                    </ul>
                                    {order.notes && (
                                        <div className="kds-ticket__order-note">
                                            <Icon name="note" size={16} />
                                            <span>{order.notes}</span>
                                        </div>
                                    )}
                                    {primaryAction && (
                                        <button
                                            type="button"
                                            className={`kds-ticket__action kds-ticket__action--${primaryAction.toLowerCase()}`}
                                            onClick={() => updateStatus(order.id, order.status, primaryAction)}
                                            disabled={busyId === order.id}
                                        >
                                            {busyId === order.id ? 'Actualizando…' : ACTION_LABEL[primaryAction] || STATUS_LABELS[primaryAction]}
                                        </button>
                                    )}
                                </article>
                            )
                                })}
                            </section>
                        ))}
                    </div>
                )}
            </div>
        </div>
    )
}
