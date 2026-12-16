'use client'

import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { QuantityControl } from '@/components/ui/Field'
import { EmptyState, InlineAlert } from '@/components/ui/Feedback'
import { money } from '@/lib/pos/queue'
import { unitPrice, composeNotes } from './model'
import { CustomerSection } from './CustomerSection'
import type { PosController } from './usePosController'

/** El pedido: renglones, cliente y el siguiente paso siempre a la vista. */
export function TicketPanel({ pos }: { pos: PosController }) {
    const { orderItems, editing, processing, total, toCharge, toReturn, paidSoFar, diff } = pos
    const empty = orderItems.length === 0
    const changed = pos.itemsChanged || pos.editingDetailsChanged
    /** Lo que se quita de lo ya pedido (con vuelta atrás). */
    const removed = diff ? diff.remove : []
    const undoRemove = (id: string) => {
        const original = editing!.original.find((l) => l.sent!.id === id)
        if (!original) return
        pos.setOrderItems((prev) => prev.some((l) => l.lineId === original.lineId)
            ? prev.map((l) => (l.lineId === original.lineId ? original : l))
            : prev.concat(original))
    }

    return (
        <section className="sv-ticket" aria-label="Pedido">
            <div className="sv-ticket__head">
                <button type="button" className="sv-link sv-ticket__back" onClick={() => pos.setMobileTab('catalog')}>
                    <Icon name="chevronLeft" size={18} /> Agregar más
                </button>
                <h2>{editing ? `Modificar ${editing.label}` : 'Pedido nuevo'}</h2>
                {editing && <button type="button" className="sv-link" onClick={pos.cancelEditingOrder}>Salir sin guardar</button>}
                {!editing && !empty && <button type="button" className="sv-link" onClick={() => pos.setOrderItems([])}>Borrar pedido</button>}
            </div>
            <div className="sv-ticket__scroll">
                {pos.editStale && (
                    <InlineAlert tone="warning">
                        Otro equipo cambió este pedido. <button type="button" className="sv-link" onClick={() => pos.editingOrder && pos.startEdit(pos.editingOrder)}>Volver a cargarlo</button>
                    </InlineAlert>
                )}
                {empty ? (
                    <EmptyState compact icon="plus" title={editing ? 'No queda ningún producto' : 'Toca un producto'}
                        description={editing ? 'Agrega otro o cancela el pedido.' : 'Aparece aquí y puedes cobrarlo de inmediato.'} />
                ) : (
                    <ul className="sv-lines">
                        {orderItems.map((item) => (
                            <li key={item.lineId} className="sv-line">
                                <div className="sv-line__info">
                                    <span className="sv-line__name">{item.product.name}{editing && !item.sent && <span className="sv-tag sv-tag--new">Nuevo</span>}</span>
                                    {composeNotes(item) && <span className="sv-line__notes">{composeNotes(item)}</span>}
                                    <button type="button" className="sv-link sv-line__edit" onClick={() => pos.openLineEditor(item)}
                                        aria-label={`Cambiar ${item.product.name}: nota, extras o quitar`}>Nota, extras o quitar</button>
                                </div>
                                <div className="sv-line__side">
                                    <span className="sv-line__price">{money(unitPrice(item) * item.quantity)}</span>
                                    <QuantityControl value={item.quantity} label={`Cantidad de ${item.product.name}`}
                                        onDecrement={() => pos.updateQuantity(item.lineId, -1)} onIncrement={() => pos.updateQuantity(item.lineId, 1)} />
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
                {removed.length > 0 && (
                    <ul className="sv-removed" aria-label="Se quita del pedido">
                        {removed.map((r) => (
                            <li key={r.item_id}>
                                <span>Ya no: {r.quantity} × {r.name}</span>
                                <button type="button" className="sv-link" onClick={() => undoRemove(r.item_id)}>Deshacer</button>
                            </li>
                        ))}
                    </ul>
                )}
                <CustomerSection pos={pos} />
            </div>
            <div className="sv-ticket__foot">
                <div className="sv-total">
                    <span>Total</span>
                    <strong>{money(total)}</strong>
                </div>
                {editing && paidSoFar > 0 && (
                    <p className={`sv-balance${toReturn > 0 ? ' is-return' : toCharge > 0 ? ' is-owed' : ''}`} aria-live="polite">
                        Pagado {money(paidSoFar)} · {toReturn > 0 ? `Devuelve ${money(toReturn)}` : toCharge > 0 ? `Falta cobrar ${money(toCharge)}` : 'Queda pagado'}
                    </p>
                )}
                {pos.editBlocked && <InlineAlert tone="warning">{pos.editBlocked}</InlineAlert>}
                {editing ? (
                    <>
                        {toCharge > 0 ? (
                            <Button variant="primary" size="xl" block className="sv-go" loading={processing} disabled={empty || !!pos.editBlocked || pos.editStale}
                                onClick={() => void pos.submitEdit('pay')}>{changed ? `Guardar y cobrar ${money(toCharge)}` : `Cobrar ${money(toCharge)}`}</Button>
                        ) : (
                            <Button variant="primary" size="xl" block className="sv-go" loading={processing} disabled={empty || !changed || !!pos.editBlocked || pos.editStale}
                                onClick={() => void pos.submitEdit('done')}>{toReturn > 0 ? `Guardar y devolver ${money(toReturn)}` : 'Guardar cambios'}</Button>
                        )}
                        {toCharge > 0 && changed && (
                            <Button variant="secondary" size="lg" block disabled={processing || empty || !!pos.editBlocked || pos.editStale} onClick={() => void pos.submitEdit('done')}>Guardar y cobrar después</Button>
                        )}
                        {pos.canCancel && pos.editingOrder && (
                            <button type="button" className="sv-link sv-danger" onClick={() => pos.openCancel(pos.editingOrder!)}>Cancelar pedido</button>
                        )}
                    </>
                ) : (
                    <>
                        <Button variant="primary" size="xl" block className="sv-go" disabled={empty || processing} onClick={() => pos.openPayment('cash')}>Cobrar en efectivo</Button>
                        <div className="sv-pair">
                            <Button variant="secondary" size="lg" disabled={empty || processing} onClick={() => pos.openPayment('card')}>Tarjeta</Button>
                            <Button variant="secondary" size="lg" disabled={empty || processing} onClick={() => pos.openPayment('transfer')}>Transferencia</Button>
                        </div>
                        <Button variant="plain" block disabled={empty || processing} onClick={pos.handleSendToKitchen}>
                            {pos.kitchenEnabled ? 'Mandar a cocina y cobrar después' : 'Paga al recoger'}
                        </Button>
                    </>
                )}
            </div>
        </section>
    )
}
