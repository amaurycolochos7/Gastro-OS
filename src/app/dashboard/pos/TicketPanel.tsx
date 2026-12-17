'use client'

import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/Feedback'
import { money } from '@/lib/pos/queue'
import { unitPrice, composeNotes } from './model'
import { CustomerSection } from './CustomerSection'
import type { PosController } from './usePosController'

/** La cuenta: lo pedido, el cliente y los dos caminos (cobrar ahora o que pague al entregar). */
export function TicketPanel({ pos, onMore }: { pos: PosController; onMore: (id: string) => void }) {
    const { orderItems, editing, processing, total, toCharge, toReturn, paidSoFar, diff } = pos
    const empty = orderItems.length === 0
    const changed = pos.itemsChanged || pos.editingDetailsChanged
    const removed = diff ? diff.remove : []
    const putBack = (id: string) => {
        const original = editing!.original.find((l) => l.sent!.id === id)
        if (!original) return
        pos.setOrderItems((prev) => prev.some((l) => l.lineId === original.lineId)
            ? prev.map((l) => (l.lineId === original.lineId ? original : l))
            : prev.concat(original))
    }
    // Domicilio nuevo sin dirección: se pide antes de continuar.
    const missingAddress = !editing && pos.serviceType === 'delivery' && !pos.customer.deliveryAddress.trim()
    const blocked = empty || processing || missingAddress
    const locked = !!pos.editBlocked || pos.editStale

    return (
        <section className="pv-ticket" aria-label="Pedido">
            <div className="pv-head2">
                <h2>{editing ? `Pedido ${editing.label}` : 'Pedido nuevo'}</h2>
                {editing && <button type="button" className="pv-link" onClick={pos.cancelEditingOrder}>Salir sin guardar</button>}
                {!editing && !empty && <button type="button" className="pv-link" onClick={() => pos.setOrderItems([])}>Borrar</button>}
            </div>
            <button type="button" className="pv-add" onClick={() => pos.setMobileTab('catalog')}>＋ Agregar más productos</button>
            <div className="pv-lines">
                {pos.editStale && (
                    <InlineAlert tone="warning">
                        Otro equipo cambió este pedido. <button type="button" className="pv-link" onClick={() => pos.editingOrder && pos.startEdit(pos.editingOrder)}>Volver a cargarlo</button>
                    </InlineAlert>
                )}
                {empty && <p className="pv-empty">{editing ? 'No queda ningún producto. Agrega otro o cancela el pedido.' : 'Toca un producto de la carta.'}</p>}
                <ul>
                    {orderItems.map((item) => (
                        <li key={item.lineId}>
                            <button type="button" className="pv-line" onClick={() => pos.openLine(item)} aria-label={`Cambiar ${item.product.name}`}>
                                <span className="pv-line__qty">{item.quantity}</span>
                                <span className="pv-line__name">
                                    {item.product.name}{editing && !item.sent && <span className="pv-tag pv-tag--new">Nuevo</span>}
                                    <em>{composeNotes(item) || (pos.ingredientsFor(item.product).length ? 'Con todo' : 'Cambiar o quitar')}</em>
                                </span>
                                <span className="pv-line__price">{money(unitPrice(item) * item.quantity)}</span>
                            </button>
                        </li>
                    ))}
                    {removed.map((r) => (
                        <li key={r.item_id} className="pv-removed">
                            <span>Ya no: {r.quantity} × {r.name}</span>
                            <button type="button" className="pv-link" onClick={() => putBack(r.item_id)}>Volver a poner</button>
                        </li>
                    ))}
                </ul>
                {editing && pos.editingOrder && (
                    <div className="pv-more">
                        <Button variant="secondary" size="lg" block onClick={() => onMore(editing.id)}>Imprimir, WhatsApp y más</Button>
                    </div>
                )}
            </div>
            <div className="pv-foot">
                <CustomerSection pos={pos} />
                <div className="pv-total">
                    <span>{editing && paidSoFar > 0 ? `Total · ya pagó ${money(paidSoFar)}` : 'Total'}</span>
                    <strong>{money(total)}</strong>
                </div>
                {editing && paidSoFar > 0 && (toReturn > 0 || toCharge > 0) && (
                    <p className="pv-balance" aria-live="polite">{toReturn > 0 ? `Devuelve ${money(toReturn)}` : `Falta cobrar ${money(toCharge)}`}</p>
                )}
                {pos.editBlocked && <InlineAlert tone="warning">{pos.editBlocked}</InlineAlert>}
                {missingAddress && !empty && <p className="pv-balance">Escribe la dirección para continuar</p>}
                {!editing ? (
                    <div className="pv-cta">
                        <button type="button" className="pv-big pv-big--money" disabled={blocked} onClick={() => pos.openPayment(pos.paymentMethod)}>
                            Cobrar ahora<small>y preparar</small>
                        </button>
                        <button type="button" className="pv-big pv-big--prep" disabled={blocked} onClick={pos.handleSendToKitchen}>
                            Preparar<small>paga al entregar</small>
                        </button>
                    </div>
                ) : toReturn > 0 ? (
                    <button type="button" className="pv-big pv-big--money" disabled={empty || processing || locked} onClick={() => void pos.submitEdit('done')}>
                        Guardar y devolver {money(toReturn)}
                    </button>
                ) : toCharge > 0 ? (
                    <div className={changed ? 'pv-cta' : ''}>
                        <button type="button" className="pv-big pv-big--money" disabled={empty || processing || locked} onClick={() => void pos.submitEdit('pay')}>
                            Cobrar {money(toCharge)}{changed && <small>guardar cambios</small>}
                        </button>
                        {changed && (
                            <button type="button" className="pv-big pv-big--prep" disabled={empty || processing || locked} onClick={() => void pos.submitEdit('done')}>
                                Guardar<small>paga al entregar</small>
                            </button>
                        )}
                    </div>
                ) : (
                    <button type="button" className="pv-big pv-big--dark" disabled={empty || !changed || processing || locked} onClick={() => void pos.submitEdit('done')}>
                        Guardar cambios
                    </button>
                )}
            </div>
        </section>
    )
}
