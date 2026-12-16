'use client'

// Pedidos: qué preparar, qué entregar y qué falta cobrar. Cada tarjeta trae todo lo que lleva y un
// botón grande con el siguiente paso.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { SearchInput, normalizeSearch } from '@/components/ui/Field'
import { Badge, EmptyState, LoadingState } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Chips } from '@/components/ui/Data'
import { Modal } from '@/components/ui/Overlay'
import { Icon } from '@/components/ui/Icon'
import { orderTotalOf } from '@/lib/offline/pos-ops'
import { balanceOf, buildQueue, callNumber, isNewItem, minutesSince, money, nameOf, whoOf } from '@/lib/pos/queue'
import { formatPhone } from '@/lib/whatsapp/phone'
import { VISIBLE_ORDERS, type OpenOrder } from './model'
import type { PosController } from './usePosController'

type Filter = 'all' | 'unpaid' | 'delivery' | 'whatsapp'
const FILTERS: Record<Filter, (o: OpenOrder) => boolean> = {
    all: () => true,
    unpaid: (o) => balanceOf(o) > 0,
    delivery: (o) => o.service_type === 'delivery',
    whatsapp: (o) => o.source === 'whatsapp',
}
const SERVICE: Record<string, string> = { dine_in: 'Aquí', takeaway: 'Para llevar', delivery: 'A domicilio' }

export function OrdersBoard({ pos }: { pos: PosController }) {
    const { openOrders, loadingOpenOrders, realtimeStatus, canPrint, online } = pos
    const [filter, setFilter] = useState<Filter>('all')
    const [search, setSearch] = useState('')
    const [showAll, setShowAll] = useState(false)
    const [moreId, setMoreId] = useState<string | null>(null)
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
    const q = normalizeSearch(search.trim())
    const shown = openOrders.filter((o) => FILTERS[filter](o)
        && (!q || normalizeSearch(`${callNumber(o)} ${o.table_number ?? ''} ${o.folio ?? ''} ${o.customer_name ?? ''} ${o.customer_phone ?? ''}`).includes(q)))
    const queue = buildQueue(shown)
    const preparing = queue.preparing.concat(queue.waiting)
    const groups: { id: string; title: string; orders: OpenOrder[] }[] = [
        { id: 'prep', title: 'Por preparar', orders: preparing },
        { id: 'ready', title: 'Listos para entregar', orders: queue.ready },
        { id: 'owed', title: 'Entregados por cobrar', orders: queue.owed },
    ]
    const rt = realtimeStatus === 'live' ? 'En vivo' : realtimeStatus === 'connecting' ? 'Conectando…' : 'Actualizando cada 10 s'
    const more = openOrders.find((o) => o.id === moreId) || null
    /** Muchas tarjetas ponen lento un iPad antiguo: se dibujan las primeras. */
    let room = showAll || q ? Infinity : VISIBLE_ORDERS

    return (
        <section className="sv-board" aria-label="Pedidos">
            <div className="sv-board__head">
                <span className={`till-dot till-dot--${realtimeStatus}`} title={rt} role="img" aria-label={rt} />
                {pos.branchCount > 1 && pos.branch && <Badge tone="neutral">{pos.branch.name}</Badge>}
                <SearchInput value={search} onChange={setSearch} placeholder="Número, nombre o teléfono" label="Buscar pedido" />
                <Chips<Filter> label="Filtrar pedidos" value={filter} onChange={setFilter}
                    options={[{ value: 'all', label: 'Todos' }, { value: 'unpaid', label: 'Por cobrar', count: openOrders.filter(FILTERS.unpaid).length },
                        { value: 'delivery', label: 'Domicilio' }, { value: 'whatsapp', label: 'WhatsApp' }]} />
                {pos.canTogglePrint && (
                    <Button size="sm" variant={canPrint ? 'plain' : 'danger-tinted'} leadingIcon="printer" onClick={pos.togglePrinting} disabled={pos.togglingPrint} aria-pressed={pos.printEnabled}>
                        {!online ? 'Sin impresión' : pos.printEnabled ? 'Imprimir: Sí' : 'Imprimir: No'}
                    </Button>
                )}
                <Link className="sv-link" href="/dashboard/orders">Historial y entregados</Link>
            </div>
            <div className="sv-board__body">
                {loadingOpenOrders ? <LoadingState label="Cargando pedidos…" />
                    : openOrders.length === 0 ? <EmptyState compact icon="receipt" title="No hay pedidos pendientes" description="Los pedidos nuevos aparecen aquí hasta que se entregan y se cobran." />
                        : shown.length === 0 ? <EmptyState compact icon="search" title="Sin resultados" description="Ningún pedido coincide." />
                            : groups.map((g) => {
                                const list = g.orders.slice(0, Math.max(0, room))
                                room -= list.length
                                if (!g.orders.length) return null
                                return (
                                    <div key={g.id} className="sv-group">
                                        <h2>{g.title} ({g.orders.length})</h2>
                                        <div className="sv-cards">
                                            {list.map((o) => <OrderCard key={o.id} pos={pos} o={o} now={now} first={queue.waiting[0]} onMore={setMoreId} />)}
                                        </div>
                                    </div>
                                )
                            })}
                {!loadingOpenOrders && !showAll && !q && shown.length > VISIBLE_ORDERS && (
                    <Button variant="secondary" block leadingIcon="chevronDown" onClick={() => setShowAll(true)}>Ver los {shown.length - VISIBLE_ORDERS} restantes</Button>
                )}
            </div>
            {more && <More pos={pos} o={more} onClose={() => setMoreId(null)} />}
        </section>
    )
}

function OrderCard({ pos, o, now, first, onMore }: { pos: PosController; o: OpenOrder; now: number; first?: OpenOrder; onMore: (id: string) => void }) {
    const due = balanceOf(o)
    const ready = o.status === 'READY'
    const delivered = o.status === 'DELIVERED'
    const toPrepare = !ready && !delivered
    const toDispatch = !toPrepare && o.service_type === 'delivery' && !o.dispatched_at
    const mins = minutesSince(o.created_at, now)
    const removed = (o.edits || []).reduce((all, e) => all.concat(e.removed), [] as NonNullable<OpenOrder['edits']>[number]['removed'])
    const added = new Set((o.edits || []).reduce((all, e) => all.concat(e.added.map((a) => a.id || '')), [] as string[]))
    const busy = pos.processing

    // El siguiente paso, en un solo botón grande.
    const main = toPrepare
        ? (pos.canPrepare ? { label: 'Ya está listo', run: () => void pos.markReady(o) } : null)
        : toDispatch ? { label: 'Ya salió', run: () => void pos.handleDispatch(o) }
            : due > 0 ? { label: `Cobrar ${money(due)}`, run: () => pos.openPaymentFor(o.id) }
                : { label: delivered ? 'Finalizar' : 'Entregar', run: () => void (delivered ? pos.handleFinalizeOrder(o) : pos.deliver(o)) }

    return (
        <article className={`sv-card${ready ? ' is-ready' : ''}${o.wa_changed ? ' is-changed' : ''}`} aria-label={`Pedido ${whoOf(o)}`}>
            <header>
                <span className="sv-card__num">{callNumber(o)}</span>
                <span className="sv-card__who">
                    <strong>{nameOf(o) || SERVICE[o.service_type || 'takeaway']}</strong>
                    <span className="sv-muted">{mins < 60 ? `hace ${mins} min` : `hace ${Math.floor(mins / 60)} h ${mins % 60} min`}{nameOf(o) ? ` · ${SERVICE[o.service_type || 'takeaway']}` : ''}</span>
                </span>
                <span className={`sv-paid${due > 0 ? ' is-owed' : ''}`}>{due > 0 ? `Debe ${money(due)}` : 'Pagado'}</span>
            </header>
            <div className="sv-card__tags">
                {o.status === 'IN_PREP' && <span className="sv-tag">Preparando</span>}
                {o.source === 'whatsapp' && <span className="sv-tag"><Icon name="message" size={16} /> WhatsApp</span>}
                {o.wa_changed && <button type="button" className="sv-tag sv-tag--new" onClick={() => pos.markWaSeen(o)}>El cliente agregó · visto</button>}
                {o.pending && <span className="sv-tag"><Icon name="wifiOff" size={16} /> Por subir</span>}
                {o.service_type === 'delivery' && o.dispatched_at && <span className="sv-tag">En camino</span>}
            </div>
            {(o.delivery_address || o.customer_phone) && (
                <p className="sv-muted">
                    {o.delivery_address && <>{o.delivery_address}{o.delivery_reference ? ` · ${o.delivery_reference}` : ''}<br /></>}
                    {o.customer_phone && formatPhone(o.customer_phone)}
                    {o.pay_with != null && Number(o.pay_with) > 0 && ` · paga con ${money(Number(o.pay_with))}`}
                </p>
            )}
            {pos.pickupPoints.length > 0 && o.source === 'whatsapp' && o.service_type === 'takeaway' && !o.pickup_notified_at && (
                <Button variant="tinted" leadingIcon="pin" onClick={() => { pos.markWaSeen(o); pos.setPickupOrder(o) }}>Avisar dónde recoger</Button>
            )}
            {o.pickup_notified_at && o.pickup_point && <p className="sv-muted">Recoge en {o.pickup_point}</p>}
            <ul className="sv-card__items">
                {o.items.map((i, k) => (
                    <li key={i.id || k}>
                        <span>{i.quantity} × {i.name_snapshot}{((i.id && added.has(i.id)) || isNewItem(o, i)) && <span className="sv-tag sv-tag--new">Nuevo</span>}</span>
                        {i.notes && <span className="sv-line__notes">{i.notes}</span>}
                    </li>
                ))}
                {removed.map((r, k) => <li key={`x${k}`} className="is-removed">Ya no: {r.quantity} × {r.name}</li>)}
            </ul>
            <p className="sv-card__total">Total {money(orderTotalOf(o))}</p>
            {main ? (
                <Button variant="primary" size="xl" block className="sv-go" disabled={busy} onClick={main.run}>{main.label}</Button>
            ) : <p className="sv-muted">En cocina</p>}
            {toPrepare && due > 0 && <Button variant="secondary" size="lg" block disabled={busy} onClick={() => pos.openPaymentFor(o.id)}>Cobrar ahora {money(due)}</Button>}
            {ready && due > 0 && !toDispatch && <Button variant="secondary" size="lg" block disabled={busy} onClick={() => void pos.deliver(o)}>Entregar y cobrar después</Button>}
            <div className="sv-card__links">
                <button type="button" className="sv-link" onClick={() => pos.startEdit(o)}>Modificar</button>
                {o.status === 'OPEN' && first && first.id !== o.id && <button type="button" className="sv-link" onClick={() => void pos.moveFirst(o, first)}>Hacer primero</button>}
                <button type="button" className="sv-link" aria-haspopup="dialog" onClick={() => onMore(o.id)}>Más</button>
            </div>
        </article>
    )
}

/** Lo que se usa poco: WhatsApp, imprimir y cancelar. */
function More({ pos, o, onClose }: { pos: PosController; o: OpenOrder; onClose: () => void }) {
    const run = (fn: () => void) => () => { onClose(); fn() }
    const canCancel = pos.canCancel && o.status !== 'CANCELLED'
    return (
        <Modal open onClose={onClose} size="sm" title={`Pedido ${whoOf(o)}`} description={o.folio}>
            <div className="ui-form">
                {o.customer_phone && !!pos.customer.waState?.enabled && (
                    <Button variant="secondary" size="lg" block leadingIcon="message" disabled={pos.resendingId === o.id} onClick={run(() => pos.setWaMenuOrder(o))}>
                        {pos.sentId === o.id ? 'Enviado' : 'Enviar por WhatsApp'}
                    </Button>
                )}
                {pos.canPrint && (
                    <Button variant="secondary" size="lg" block leadingIcon="printer" onClick={run(() => void pos.handleReprintFromSidebar(o))}>
                        {balanceOf(o) > 0 ? 'Imprimir ticket (no pagado)' : 'Reimprimir ticket completo'}
                    </Button>
                )}
                {canCancel && <Button variant="danger-tinted" size="lg" block onClick={run(() => pos.openCancel(o))}>Cancelar pedido</Button>}
                {!canCancel && <p className="sv-muted">Para cancelar pide a un administrador.</p>}
            </div>
        </Modal>
    )
}
