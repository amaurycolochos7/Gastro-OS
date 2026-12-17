'use client'

// La fila: listos y preparando, con todo lo que lleva cada pedido y un botón para el siguiente paso.
import { useEffect, useState } from 'react'
import { SearchInput, normalizeSearch } from '@/components/ui/Field'
import { LoadingState } from '@/components/ui/Feedback'
import { Chips } from '@/components/ui/Data'
import { balanceOf, buildQueue, callNumber, isNewItem, minutesSince, money, nameOf, whoOf } from '@/lib/pos/queue'
import { VISIBLE_ORDERS, type OpenOrder } from './model'
import type { PosController } from './usePosController'

type Filter = 'all' | 'unpaid' | 'delivery' | 'whatsapp'
const FILTERS: Record<Filter, (o: OpenOrder) => boolean> = {
    all: () => true,
    unpaid: (o) => balanceOf(o) > 0,
    delivery: (o) => o.service_type === 'delivery',
    whatsapp: (o) => o.source === 'whatsapp',
}
export const SERVICE: Record<string, string> = { dine_in: 'Aquí', takeaway: 'Llevar', delivery: 'Domicilio' }
/** Desde aquí el pedido va tarde. */
const LATE_MINUTES = 15

export function QueuePanel({ pos, onMore }: { pos: PosController; onMore: (id: string) => void }) {
    const { openOrders, loadingOpenOrders, realtimeStatus } = pos
    const [filter, setFilter] = useState<Filter>('all')
    const [search, setSearch] = useState('')
    const [showAll, setShowAll] = useState(false)
    const [delivered, setDelivered] = useState<OpenOrder[] | null>(null)
    const [showDelivered, setShowDelivered] = useState(false)
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
    const q = normalizeSearch(search.trim())
    const shown = openOrders.filter((o) => FILTERS[filter](o)
        && (!q || normalizeSearch(`${callNumber(o)} ${o.table_number ?? ''} ${o.folio ?? ''} ${o.customer_name ?? ''} ${o.customer_phone ?? ''}`).includes(q)))
    const queue = buildQueue(shown)
    const groups = [
        { id: 'ready', title: 'Listos', orders: queue.ready },
        { id: 'prep', title: 'Preparando', orders: queue.preparing.concat(queue.waiting) },
        { id: 'owed', title: 'Entregados por cobrar', orders: queue.owed },
    ]
    const rt = realtimeStatus === 'live' ? 'En vivo' : realtimeStatus === 'connecting' ? 'Conectando…' : 'Actualizando cada 10 s'
    /** Muchas filas ponen lento un iPad antiguo: se dibujan las primeras. */
    let room = showAll || q ? Infinity : VISIBLE_ORDERS
    const openDelivered = async () => {
        if (showDelivered) { setShowDelivered(false); return }
        setShowDelivered(true)
        setDelivered(await pos.loadDelivered())
    }

    return (
        <section className="pv-queue" aria-label="Pedidos">
            <div className="pv-tools">
                <span className={`till-dot till-dot--${realtimeStatus}`} title={rt} role="img" aria-label={rt} />
                <SearchInput value={search} onChange={setSearch} placeholder="Buscar" label="Buscar pedido" />
                {pos.canTogglePrint && (
                    <button type="button" className="pv-link" disabled={pos.togglingPrint} aria-pressed={pos.printEnabled} onClick={pos.togglePrinting}>
                        {!pos.online ? 'Sin impresión' : pos.printEnabled ? 'Imprimir: Sí' : 'Imprimir: No'}
                    </button>
                )}
            </div>
            {openOrders.length > 0 && (
                <div className="pv-filters">
                    <Chips<Filter> label="Filtrar pedidos" value={filter} onChange={setFilter}
                        options={[{ value: 'all', label: 'Todos' }, { value: 'unpaid', label: 'Deben' }, { value: 'delivery', label: 'Domicilio' }, { value: 'whatsapp', label: 'WhatsApp' }]} />
                </div>
            )}
            <div className="pv-scroll">
                {loadingOpenOrders ? <LoadingState label="Cargando pedidos…" />
                    : openOrders.length === 0 ? <p className="pv-empty">No hay pedidos pendientes.</p>
                        : shown.length === 0 ? <p className="pv-empty">Ningún pedido coincide.</p>
                            : groups.map((g) => {
                                const list = g.orders.slice(0, Math.max(0, room))
                                room -= list.length
                                if (!g.orders.length) return null
                                return (
                                    <div key={g.id} className="pv-qgroup">
                                        <h2 className={`pv-qh pv-qh--${g.id}`}><span>{g.title}</span><span>{g.orders.length}</span></h2>
                                        {list.map((o) => <Row key={o.id} pos={pos} o={o} now={now} onMore={onMore} />)}
                                    </div>
                                )
                            })}
                {!loadingOpenOrders && !showAll && !q && shown.length > VISIBLE_ORDERS && (
                    <button type="button" className="pv-row-link" onClick={() => setShowAll(true)}>Ver los {shown.length - VISIBLE_ORDERS} restantes</button>
                )}
                <button type="button" className="pv-row-link" aria-expanded={showDelivered} onClick={() => void openDelivered()}>{showDelivered ? 'Ocultar entregados' : 'Ver entregados'}</button>
                {showDelivered && (delivered === null
                    ? <p className="pv-empty">{pos.online ? 'Buscando…' : 'Sin internet no se ven los entregados.'}</p>
                    : delivered.length === 0 ? <p className="pv-empty">Todavía no hay entregados.</p>
                        : delivered.map((o) => (
                            <div key={o.id} className="pv-done">
                                <span>{whoOf(o)}</span>
                                <button type="button" className="pv-link" onClick={() => void pos.stepBack(o).then(() => pos.loadDelivered().then(setDelivered))}>Regresar</button>
                                <button type="button" className="pv-link" onClick={() => void pos.editById(o.id)}>Cambiar</button>
                            </div>
                        )))}
            </div>
        </section>
    )
}

/** El siguiente paso de un pedido. El color dice qué es: ámbar avanza la preparación, verde cobra, azul entrega. */
export function nextStep(pos: PosController, o: OpenOrder): { tone: 'prep' | 'money' | 'ready'; label: string; run: () => void } | null {
    const due = balanceOf(o)
    const delivered = o.status === 'DELIVERED'
    if (o.status !== 'READY' && !delivered) return pos.canPrepare ? { tone: 'prep', label: 'Listo', run: () => void pos.markReady(o) } : null
    if (o.service_type === 'delivery' && !o.dispatched_at) return { tone: 'prep', label: 'Ya salió', run: () => void pos.handleDispatch(o) }
    if (due > 0) return { tone: 'money', label: `Cobrar ${money(due)}`, run: () => pos.openPaymentFor(o.id) }
    return { tone: 'ready', label: delivered ? 'Finalizar' : 'Entregar', run: () => void (delivered ? pos.handleFinalizeOrder(o) : pos.deliver(o)) }
}

function Row({ pos, o, now, onMore }: { pos: PosController; o: OpenOrder; now: number; onMore: (id: string) => void }) {
    const due = balanceOf(o)
    const mins = minutesSince(o.created_at, now)
    const age = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`
    const removed = (o.edits || []).reduce((all, e) => all.concat(e.removed), [] as NonNullable<OpenOrder['edits']>[number]['removed'])
    const added = new Set((o.edits || []).reduce((all, e) => all.concat(e.added.map((a) => a.id || '')), [] as string[]))
    const step = nextStep(pos, o)

    return (
        <article className={`pv-order${pos.editingOrderId === o.id ? ' is-selected' : ''}`} aria-label={`Pedido ${whoOf(o)}`}>
            <button type="button" className="pv-order__info" onClick={() => pos.startEdit(o)} aria-label={`Abrir pedido ${whoOf(o)}`}>
                <span className="pv-order__num">{callNumber(o)}</span>
                <span className="pv-order__text">
                    <span><b>{nameOf(o) || 'Sin nombre'}</b> · <span className={mins >= LATE_MINUTES ? 'pv-late' : ''}>{age}{mins >= LATE_MINUTES ? ' · tarde' : ''}</span></span>
                    {o.items.map((i, k) => (
                        <span key={i.id || k}>
                            {i.quantity} × {i.name_snapshot}{i.notes && <em> {i.notes}</em>}
                            {((i.id && added.has(i.id)) || isNewItem(o, i)) && <span className="pv-tag pv-tag--new">Nuevo</span>}
                        </span>
                    ))}
                    {removed.map((r, k) => <span key={`x${k}`} className="pv-gone">Ya no: {r.quantity} × {r.name}</span>)}
                    <span className={due > 0 ? 'pv-debt' : 'pv-paid'}>
                        {due > 0 ? `Debe ${money(due)}` : 'Pagado'} · {SERVICE[o.service_type || 'takeaway']}
                        {o.service_type === 'delivery' && o.dispatched_at ? ' · en camino' : ''}
                    </span>
                    {o.delivery_address && <span className="pv-paid">{o.delivery_address}{o.delivery_reference ? ` · ${o.delivery_reference}` : ''}{Number(o.pay_with) > 0 ? ` · paga con ${money(Number(o.pay_with))}` : ''}</span>}
                    {o.pickup_notified_at && o.pickup_point && <span className="pv-paid">Recoge en {o.pickup_point}</span>}
                    {(o.source === 'whatsapp' || o.pending) && <span className="pv-paid">{[o.source === 'whatsapp' ? 'WhatsApp' : '', o.pending ? 'Por subir' : ''].filter(Boolean).join(' · ')}</span>}
                </span>
            </button>
            <div className="pv-order__acts">
                {step ? (
                    <button type="button" className={`pv-act pv-act--${step.tone}`} disabled={pos.processing} onClick={step.run}>{step.label}</button>
                ) : <span className="pv-act pv-act--wait">En cocina</span>}
                <button type="button" className="pv-act pv-act--more" aria-haspopup="dialog" onClick={() => onMore(o.id)}>Más</button>
                {o.wa_changed && <button type="button" className="pv-act pv-act--more" onClick={() => pos.markWaSeen(o)}>Agregó · visto</button>}
                {pos.pickupPoints.length > 0 && o.source === 'whatsapp' && o.service_type === 'takeaway' && !o.pickup_notified_at && (
                    <button type="button" className="pv-act pv-act--more" onClick={() => { pos.markWaSeen(o); pos.setPickupOrder(o) }}>Dónde recoge</button>
                )}
            </div>
        </article>
    )
}
