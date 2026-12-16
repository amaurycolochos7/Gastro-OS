'use client'

import { memo } from 'react'
import { Icon } from '@/components/ui/Icon'
import { formatPhone } from '@/lib/whatsapp/phone'
import { isPaidOrder, orderTotalOf, type LocalOrder } from '@/lib/offline/pos-ops'

export function getSlaClass(createdAt: string, status: string): string {
    if (status === 'READY') return 'sla-blue'
    if (status === 'PAID') return 'sla-green'
    const mins = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000)
    if (mins < 10) return 'sla-green'
    if (mins < 20) return 'sla-amber'
    return 'sla-red'
}

export function getTimeSince(date: string): string {
    const mins = Math.floor((Date.now() - new Date(date).getTime()) / 60000)
    return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`
}

/** Acciones de una tarjeta (funciones estables: la tarjeta solo se redibuja si cambia SU orden). */
export type OrderCardActions = {
    retomar: (o: LocalOrder) => void
    dispatch: (o: LocalOrder) => void
    finalize: (o: LocalOrder) => void
    pay: (o: LocalOrder) => void
    whatsapp: (o: LocalOrder) => void
    print: (o: LocalOrder) => void
    cancel: (o: LocalOrder) => void
    pickup: (o: LocalOrder) => void
}

type Props = {
    order: LocalOrder
    selected: boolean
    /** Cambia cada minuto: refresca el tiempo transcurrido y el color. */
    tick: number
    waEnabled: boolean
    resending: boolean
    sent: boolean
    processing: boolean
    canPrint: boolean
    canCancel: boolean
    /** El negocio tiene puntos para recoger configurados: las órdenes de WhatsApp para recoger piden avisar en cuál. */
    pickupAsk: boolean
    actions: OrderCardActions
}

/**
 * Cuenta abierta del POS. Va en su propio componente memoizado: en un iPad antiguo, escribir en un
 * campo o tocar un producto redibujaba TODAS las tarjetas (decenas) en cada tecla.
 */
export const OpenOrderCard = memo(function OpenOrderCard({ order, selected, waEnabled, resending, sent, processing, canPrint, canCancel, pickupAsk, actions }: Props) {
    const orderTotal = orderTotalOf(order)
    const isPaid = isPaidOrder(order)
    const slaClass = getSlaClass(order.created_at, order.status)
    const isSelected = selected
    const stage = order.status === 'READY' ? 'Lista' : order.status === 'IN_PREP' ? 'Preparando' : order.status === 'DELIVERED' ? 'Entregada' : 'Abierta'
    const statusLabel = order.status === 'PAID' ? 'Pagada' : isPaid ? `${stage} · Pagada` : order.status === 'DELIVERED' ? 'Entregada · por cobrar' : stage
    const statusIcon = <Icon name={order.status === 'PAID' ? 'banknote' : order.status === 'READY' ? 'checkCircle' : order.status === 'IN_PREP' ? 'flame' : 'receipt'} size={16} />

    return (
            <div key={order.id}
                className={`pos-sidebar-card ${slaClass} ${isSelected ? 'card-selected' : ''}${order.wa_changed ? ' is-wa-updated' : ''}`}
                onClick={() => actions.retomar(order)}>
    
                {/* Status strip header */}
                <div className={`pos-card-status-strip ${slaClass}`}>
                    <span className="pos-card-status-label">{statusIcon}<span>{statusLabel}</span></span>
                    <span className="pos-card-strip-end">
                        {order.wa_changed && <span className="pos-card-wa-updated" title="El cliente agregó productos por WhatsApp. Toca la orden para marcarla como vista."><Icon name="message" size={16} /> Actualizada</span>}
                        {order.pending && <span className="pos-card-pending" title="Hecha sin internet: se sube sola al volver la conexión"><Icon name="wifiOff" size={16} /> Por subir</span>}
                        <span className={`pos-time-badge ${slaClass}`}>
                            {getTimeSince(order.created_at)}
                        </span>
                    </span>
                </div>
    
                {/* Order identity */}
                <div className="pos-card-identity">
                    <span className="pos-card-folio">
                        {order.table_number || `#${order.folio}`}
                        {order.source === 'whatsapp' && <span className="pos-card-wa-origin" title="Pedido hecho por WhatsApp"> <Icon name="message" size={16} /></span>}
                    </span>
                    <span className="pos-card-item-count">{order.items.length} {order.items.length === 1 ? 'producto' : 'productos'}</span>
                </div>
                {pickupAsk && order.source === 'whatsapp' && order.service_type === 'takeaway' && !order.pickup_notified_at && (
                    <button type="button" className="pos-card-pickup-alert"
                        onClick={(e) => { e.stopPropagation(); actions.pickup(order) }}>
                        <Icon name="pin" size={16} /> <span>Falta avisar dónde recoger</span> <strong>Responder</strong>
                    </button>
                )}
                {order.pickup_notified_at && order.pickup_point && (
                    <div className="pos-card-pickup-done"><Icon name="pin" size={16} /> Recoge en {order.pickup_point}</div>
                )}
                {(order.customer_phone || order.service_type === 'delivery' || order.delivery_address || order.pay_with) && (
                    <div className="pos-card-delivery">
                        {(order.service_type === 'delivery' || order.customer_phone) && (
                            <div className="pos-card-delivery-line">
                                {order.service_type === 'delivery' && (
                                    <span style={{ fontWeight: 600, color: order.dispatched_at ? 'var(--color-success)' : 'var(--color-primary)' }}>
                                        {order.dispatched_at ? <><Icon name="bike" size={16} className="pos-inline-icon" /> En camino</> : <><Icon name="home" size={16} className="pos-inline-icon" /> A domicilio</>}
                                    </span>
                                )}
                                {order.customer_phone && (
                                    <span title="Recibe avisos por WhatsApp"><Icon name="message" size={16} className="pos-inline-icon" /> {formatPhone(order.customer_phone)}</span>
                                )}
                            </div>
                        )}
                        {order.delivery_address && (
                            <div className="pos-card-delivery-addr">
                                <Icon name="pin" size={16} className="pos-inline-icon" /> {order.delivery_address}{order.delivery_reference ? ` · ${order.delivery_reference}` : ''}
                            </div>
                        )}
                        {order.pay_with != null && Number(order.pay_with) > 0 && (
                            <div className="pos-card-delivery-pay">
                                <Icon name="banknote" size={16} className="pos-inline-icon" /> Paga con ${Number(order.pay_with).toFixed(2)}
                                {Number(order.pay_with) >= orderTotal
                                    ? ` · cambio $${(Number(order.pay_with) - orderTotal).toFixed(2)}`
                                    : ` · faltan $${(orderTotal - Number(order.pay_with)).toFixed(2)}`}
                            </div>
                        )}
                    </div>
                )}
    
                {/* Item list */}
                <div className="pos-card-items-list">
                    {order.items.slice(0, 3).map((item, idx) => (
                        <div key={idx} className="pos-card-item-row">
                            <span className="pos-card-item-qty">{item.quantity}×</span>
                            <span className="pos-card-item-name">{item.name_snapshot}{item.notes && <span className="pos-card-item-note">{item.notes}</span>}</span>
                            <span className="pos-card-item-price">${(item.price_snapshot * item.quantity).toFixed(2)}</span>
                        </div>
                    ))}
                    {order.items.length > 3 && (
                        <div className="pos-card-items-more">+{order.items.length - 3} más...</div>
                    )}
                </div>
    
                {/* Total row */}
                <div className="pos-card-total-row">
                    <span className="pos-card-total-label">Total</span>
                    <span className="pos-card-total-amount">${orderTotal.toFixed(2)}</span>
                </div>
    
                {/* Actions: fila 1 = acción principal (a lo ancho), fila 2 = Retomar + íconos.
                    Así nunca se desborda la columna ni se parte el texto de los botones. */}
                {(() => {
                    const showDispatch = order.service_type === 'delivery' && !order.dispatched_at
                    const showCobrar = !isPaid
                    // Pagada pero aún en cocina: no se finaliza, para que no desaparezca de la comanda.
                    const showFinalize = isPaid && order.status !== 'OPEN' && order.status !== 'IN_PREP'
                    const showCancel = canCancel && order.paid === 0 && (order.status === 'OPEN' || order.status === 'IN_PREP' || order.status === 'READY')
                    const mainCount = (showDispatch ? 1 : 0) + (showCobrar || showFinalize ? 1 : 0)
                    // Tocar la tarjeta ya la retoma; aquí solo van los íconos que apliquen.
                    const hasIcons = !!(order.customer_phone && waEnabled) || canPrint || showCancel
                    return (
                        <div className="pos-card-actionbar">
                            {mainCount > 0 && (
                                <div className={`pos-card-actionbar-main ${mainCount === 1 ? 'single' : ''}`}>
                                    {showDispatch && (
                                        <button className="pos-card-action-btn pos-card-action-finalizar"
                                            onClick={(e) => { e.stopPropagation(); actions.dispatch(order) }}
                                            disabled={processing}
                                            title={order.customer_phone ? 'Marca que salió y avisa al cliente por WhatsApp' : 'Marca que el pedido salió'}>
                                            <Icon name="bike" size={18} />
                                            <span>Ya salió</span>
                                        </button>
                                    )}
                                    {showFinalize && (
                                        <button className="pos-card-action-btn pos-card-action-finalizar"
                                            onClick={(e) => { e.stopPropagation(); actions.finalize(order) }}
                                            disabled={processing}>
                                            <Icon name="checkCircle" size={18} />
                                            <span>Finalizar</span>
                                        </button>
                                    )}
                                    {showCobrar && (
                                        <button className="pos-card-action-btn pos-card-action-cobrar"
                                            onClick={(e) => { e.stopPropagation(); actions.pay(order) }}
                                            disabled={processing}>
                                            <Icon name="banknote" size={18} />
                                            <span>Cobrar ${(orderTotal - order.paid).toFixed(2)}</span>
                                        </button>
                                    )}
                                </div>
                            )}
                            {hasIcons && (
                            <div className="pos-card-actionbar-sub">
                                <div className="pos-card-actionbar-icons">
                                {/* WhatsApp: enviar resumen o preguntar con cuánto paga */}
                                {order.customer_phone && waEnabled && (
                                    <button className="pos-card-action-btn pos-card-action-icon pos-card-action-wa"
                                        onClick={(e) => { e.stopPropagation(); actions.whatsapp(order) }}
                                        disabled={resending}
                                        title="Enviar por WhatsApp" aria-label="Enviar por WhatsApp" aria-haspopup="dialog">
                                        {resending
                                            ? <span className="pos-card-action-spin" aria-hidden />
                                            : sent ? <Icon name="check" size={16} /> : <Icon name="message" size={18} />}
                                    </button>
                                )}
                                {/* Imprimir: también sin pagar (ticket del repartidor con NO PAGADO y cambio) */}
                                {canPrint && <button className="pos-card-action-btn pos-card-action-icon pos-card-action-retomar"
                                    onClick={(e) => { e.stopPropagation(); actions.print(order) }}
                                    title={isPaid ? 'Reimprimir ticket' : 'Imprimir ticket (no pagado)'}
                                    aria-label={isPaid ? 'Reimprimir ticket' : 'Imprimir ticket'}>
                                    <Icon name="printer" size={18} />
                                </button>}
                                {showCancel && (
                                    <button className="pos-card-action-btn pos-card-action-icon pos-card-action-cancel"
                                        onClick={(e) => { e.stopPropagation(); actions.cancel(order) }}
                                        title="Cancelar orden" aria-label="Cancelar orden">
                                        <Icon name="x" size={18} />
                                    </button>
                                )}
                                </div>
                            </div>
                            )}
                        </div>
                    )
                })()}
            </div>
    )
})
