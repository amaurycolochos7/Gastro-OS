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
    const statusIcon = order.status === 'PAID'
        ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--success)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
        : order.status === 'READY'
            ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--success)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
            : order.status === 'IN_PREP'
                ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--warning-fill)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" /></svg>
                : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ink-2)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline points="10 9 9 9 8 9" /></svg>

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
                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></svg>
                                            <span>Ya salió</span>
                                        </button>
                                    )}
                                    {showFinalize && (
                                        <button className="pos-card-action-btn pos-card-action-finalizar"
                                            onClick={(e) => { e.stopPropagation(); actions.finalize(order) }}
                                            disabled={processing}>
                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
                                            <span>Finalizar</span>
                                        </button>
                                    )}
                                    {showCobrar && (
                                        <button className="pos-card-action-btn pos-card-action-cobrar"
                                            onClick={(e) => { e.stopPropagation(); actions.pay(order) }}
                                            disabled={processing}>
                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg>
                                            <span>Cobrar</span>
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
                                            : sent ? <Icon name="check" size={16} /> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" /></svg>}
                                    </button>
                                )}
                                {/* Imprimir: también sin pagar (ticket del repartidor con NO PAGADO y cambio) */}
                                {canPrint && <button className="pos-card-action-btn pos-card-action-icon pos-card-action-retomar"
                                    onClick={(e) => { e.stopPropagation(); actions.print(order) }}
                                    title={isPaid ? 'Reimprimir ticket' : 'Imprimir ticket (no pagado)'}
                                    aria-label={isPaid ? 'Reimprimir ticket' : 'Imprimir ticket'}>
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 6 2 18 2 18 9" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></svg>
                                </button>}
                                {showCancel && (
                                    <button className="pos-card-action-btn pos-card-action-icon pos-card-action-cancel"
                                        onClick={(e) => { e.stopPropagation(); actions.cancel(order) }}
                                        title="Cancelar orden" aria-label="Cancelar orden">
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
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
