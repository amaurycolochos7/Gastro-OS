'use client'

// Lista de la fila, detalle de la comanda y orden de los pendientes.
import { Button } from '@/components/ui/Button'
import { formatPhone } from '@/lib/whatsapp/phone'
import { arrivedAt, balanceOf, callNumber, isNewItem, minutesSince, money, nameOf, nextAction, shortMoney, whoOf } from '@/lib/truck/queue'
import { orderTotalOf } from '@/lib/offline/pos-ops'
import type { OpenOrder } from '../pos/model'
import type { Truck } from './useTruck'

const SERVICE: Record<string, string> = { dine_in: 'Aquí', takeaway: 'Para llevar', delivery: 'A domicilio' }
const METHOD: Record<string, string> = { cash: 'efectivo', card: 'tarjeta', transfer: 'transferencia' }
const STATE: Record<string, string> = { OPEN: 'En espera', IN_PREP: 'Preparando', READY: 'Listo', DELIVERED: 'Entregado' }
const clock = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

export function Money({ order, unknown }: { order: OpenOrder; unknown: boolean }) {
    if (unknown) return <span className="tk-owes">Verificar pago</span>
    const due = balanceOf(order)
    return due > 0 ? <span className="tk-owes">Debe {shortMoney(due)}</span> : <span className="tk-paid">Pagado</span>
}

/** Siguiente paso de un pedido: texto corto, texto completo y qué hace. */
function step(t: Truck, o: OpenOrder) {
    const action = nextAction(o, t.unknown.has(o.id))
    const who = whoOf(o)
    switch (action.kind) {
        case 'start': return { kind: action.kind, short: 'Empezar', long: `Empezar ${who}`, run: () => t.start(o) }
        case 'ready': return { kind: action.kind, short: 'Listo', long: `Marcar listo ${who}`, run: () => t.ready(o) }
        case 'deliver': return { kind: action.kind, short: o.status === 'DELIVERED' ? 'Ya salió' : 'Entregar', long: o.status === 'DELIVERED' ? `Ya salió ${who}` : `Entregar ${who}`, run: () => t.deliver(o) }
        case 'collect': return { kind: action.kind, short: 'Cobrar', long: `Cobrar ${money(balanceOf(o))} a ${who}`, run: () => t.startPay({ type: 'order', id: o.id }) }
        default: return null
    }
}
const needsPrep = (kind: string) => kind === 'start' || kind === 'ready'

function Row({ t, o, note }: { t: Truck; o: OpenOrder; note?: string }) {
    const since = o.status === 'READY' ? o.ready_at || o.created_at : o.status === 'IN_PREP' ? o.prep_started_at || o.created_at : arrivedAt(o)
    const n = callNumber(o)
    const next = step(t, o)
    const quick = next && !(needsPrep(next.kind) && !t.canPrepare) ? next : null
    const sub = [note || STATE[o.status], o.pending ? 'por subir' : '', t.repeated.has(n) ? `folio ${o.folio}` : ''].filter(Boolean).join(' · ')
    const selected = t.selected?.id === o.id
    return (
        <li className={`tk-row${selected ? ' is-selected' : ''}`}>
            <button type="button" className="tk-row__main" aria-current={selected || undefined} onClick={() => t.openDetail(o.id)}>
                <span className="tk-row__n num">{n}</span>
                <span className="tk-row__who">
                    <span className="tk-row__name">{nameOf(o) || `Pedido ${n}`}</span>
                    <span className="tk-row__sub">{sub}</span>
                </span>
                <span className="tk-row__end">
                    <span className="tk-row__min">{minutesSince(since, t.now)} min</span>
                    <Money order={o} unknown={t.unknown.has(o.id)} />
                </span>
            </button>
            {quick && <button type="button" className="tk-row__go" onClick={quick.run} aria-label={quick.long}>{quick.short}</button>}
        </li>
    )
}

function Group({ title, count, extra }: { title: string; count: number; extra?: React.ReactNode }) {
    return (
        <div className="tk-group">
            <h2>{title} <span className="num">{count}</span></h2>
            {extra}
        </div>
    )
}

export function QueueList({ t }: { t: Truck }) {
    const { queue } = t
    return (
        <section className="tk-list" aria-label="Mi fila">
            <div className="tk-list__scroll">
                {!t.all.length && <p className="tk-hint">No hay pedidos en la fila.</p>}
                {queue.ready.length > 0 && <><Group title="Listos para entregar" count={queue.ready.length} /><ul>{queue.ready.map((o) => <Row key={o.id} t={t} o={o} />)}</ul></>}
                {queue.preparing.length > 0 && <><Group title="Preparando" count={queue.preparing.length} /><ul>{queue.preparing.map((o) => <Row key={o.id} t={t} o={o} />)}</ul></>}
                {queue.waiting.length > 0 && (
                    <>
                        <Group title="En espera" count={queue.waiting.length}
                            extra={queue.waiting.length > 1 && <Button variant="plain" onClick={() => t.setView('reorder')}>Reordenar</Button>} />
                        <ul>{queue.waiting.map((o, i) => <Row key={o.id} t={t} o={o} note={i === 0 ? 'Sigue' : 'En espera'} />)}</ul>
                    </>
                )}
                {queue.owed.length > 0 && <><Group title="Entregados sin cobrar" count={queue.owed.length} /><ul>{queue.owed.map((o) => <Row key={o.id} t={t} o={o} />)}</ul></>}
            </div>
            <div className="tk-list__foot">
                <Button variant="primary" size="xl" block leadingIcon="plus" onClick={t.newOrder}>
                    {t.pos.orderItems.length ? 'Seguir con el borrador' : 'Nuevo pedido'}
                </Button>
            </div>
        </section>
    )
}

export function Reorder({ t }: { t: Truck }) {
    const list = t.queue.waiting
    return (
        <section className="tk-reorder" aria-label="Reordenar la fila">
            <h1>En espera</h1>
            <p className="tk-hint">Solo se mueven los pendientes. Lo que ya se prepara no cambia.</p>
            <ul>
                {list.map((o, i) => (
                    <li key={o.id} className="tk-reorder__row">
                        <span className="tk-row__n num">{callNumber(o)}</span>
                        <span className="tk-row__who">
                            <span className="tk-row__name">{nameOf(o) || 'Sin nombre'}</span>
                            <span className="tk-row__sub">{i === 0 ? 'Sigue' : `Va en lugar ${i + 1}`} · llegó {clock(o.created_at)}</span>
                        </span>
                        <Button size="lg" variant="tinted" leadingIcon="chevronUp" disabled={i === 0} onClick={() => t.move(i, -1)} aria-label={`Adelantar ${whoOf(o)}`}>Adelantar</Button>
                        <Button size="lg" variant="secondary" leadingIcon="chevronDown" disabled={i === list.length - 1} onClick={() => t.move(i, 1)} aria-label={`Bajar ${whoOf(o)}`}>Bajar</Button>
                    </li>
                ))}
            </ul>
            <div className="tk-reorder__foot">
                {t.lastMove && <Button variant="secondary" size="xl" onClick={t.undoMove}>Deshacer</Button>}
                <Button variant="primary" size="xl" onClick={t.goQueue}>Volver a mi fila</Button>
            </div>
        </section>
    )
}

export function Detail({ t }: { t: Truck }) {
    const o = t.selected
    if (!o) return <section className="tk-detail tk-detail--empty"><p className="tk-hint">Toca «Nuevo pedido» para empezar.</p></section>
    const unknown = t.unknown.has(o.id)
    const due = balanceOf(o)
    const main = step(t, o)
    const blocked = !!main && needsPrep(main.kind) && !t.canPrepare
    const paid = o.payments || []
    const last = paid[paid.length - 1]
    const next = t.queue.waiting.find((w) => w.id !== o.id)
    return (
        <section className="tk-detail" aria-label={`Comanda ${whoOf(o)}`}>
            <div className="tk-detail__scroll">
                <button type="button" className="tk-back" onClick={() => t.setDetailOpen(false)}>‹ Mi fila</button>
                <p className="tk-detail__state">{STATE[o.status]} · {SERVICE[o.service_type || 'dine_in']} · {minutesSince(o.created_at, t.now)} min</p>
                <div className="tk-detail__head">
                    <h1><span className="num tk-detail__n">{callNumber(o)}</span> {nameOf(o)}</h1>
                    <Money order={o} unknown={unknown} />
                </div>
                {o.service_type === 'delivery' && o.delivery_address && (
                    <p className="tk-hint">{[o.delivery_address, o.delivery_reference, o.customer_phone && formatPhone(o.customer_phone)].filter(Boolean).join(' · ')}</p>
                )}
                <ul className="tk-items">
                    {o.items.map((i, k) => (
                        <li key={i.id || k} className={isNewItem(o, i) ? 'is-new' : undefined}>
                            <span className="tk-items__qty num">{i.quantity} ×</span>
                            <span className="tk-items__name">
                                {i.name_snapshot}{isNewItem(o, i) && <span className="tk-items__new">Nuevo</span>}
                                {i.notes && <span className="tk-items__note">{i.notes}</span>}
                            </span>
                            <span className="tk-items__price num">{money(i.price_snapshot * i.quantity)}</span>
                        </li>
                    ))}
                </ul>
                {Number(o.discount_amount) > 0 && <p className="tk-hint">Descuento −{money(Number(o.discount_amount))}</p>}
                <div className="tk-sum"><span>Total</span><strong className="num">{money(orderTotalOf(o))}</strong></div>
                {unknown ? (
                    <p className="tk-warn">Hay un cobro que no se pudo guardar. Revísalo en «sin subir» antes de cobrar o cancelar.</p>
                ) : due > 0 ? (
                    <p className="tk-warn">Falta cobrar <strong className="num">{money(due)}</strong></p>
                ) : last ? (
                    <p className="tk-ok">Pagado con {METHOD[last.method]}{last.paid_at ? ` a las ${clock(last.paid_at)}` : ''}{last.reference ? ` · ref. ${last.reference}` : ''}</p>
                ) : null}
                <div className="tk-links">
                    <Button variant="plain" onClick={() => t.addTo(o)}>Agregar productos</Button>
                    {due > 0 && !unknown && main?.kind !== 'collect' && <Button variant="plain" onClick={() => t.startPay({ type: 'order', id: o.id })}>Cobrar ahora</Button>}
                    {t.pos.canPrint && <Button variant="plain" onClick={() => t.pos.cardActions.print(o)}>Imprimir ticket</Button>}
                    {t.pos.canCancel && !o.paid && !unknown && <Button variant="plain" className="tk-danger" onClick={() => t.pos.cardActions.cancel(o)}>Cancelar pedido</Button>}
                </div>
                <p className="tk-folio">Folio {o.folio}</p>
            </div>
            <div className="tk-detail__foot">
                {next && o.status === 'IN_PREP' && (
                    <button type="button" className="tk-next" onClick={() => t.openDetail(next.id)}>
                        <span>Después: <strong>{whoOf(next)}</strong></span><span>Ver ›</span>
                    </button>
                )}
                {blocked && <p className="tk-warn">Para empezar y marcar listo, el dueño debe activar «Preparar pedidos» en Negocio, Permisos del cajero.</p>}
                {main && <Button variant="primary" size="xl" block disabled={blocked} className="tk-main" onClick={main.run}>{main.long}</Button>}
            </div>
        </section>
    )
}
