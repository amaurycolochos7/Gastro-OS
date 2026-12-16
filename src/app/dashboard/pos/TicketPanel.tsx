'use client'

import { useState } from 'react'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Input, CurrencyInput, SegmentedControl, QuantityControl, PHONE_KEYPAD_PROPS, phoneDigits } from '@/components/ui/Field'
import { InlineAlert, EmptyState } from '@/components/ui/Feedback'
import { normalizePhone, formatPhone } from '@/lib/whatsapp/phone'
import { unitPrice, composeNotes, recentAddresses, VISIBLE_ADDRESSES, type ServiceType } from './model'
import type { PosController } from './usePosController'

/** La orden: servicio, cliente (plegado hasta que se necesita), renglones y cobro siempre visible. */
export function TicketPanel({ pos }: { pos: PosController }) {
    const { orderItems, editingOrderId, editingOrderItems, payingOpenOrderId, processing, kitchenEnabled } = pos
    const total = editingOrderId ? pos.editingBase + pos.subtotal : pos.subtotal
    const count = (editingOrderId ? editingOrderItems.reduce((n, i) => n + i.quantity, 0) : 0) + pos.itemCount
    return (
        <div className={`pos-order-panel till-ticket${pos.mobileTab === 'builder' ? ' pos-tab-active' : ''}`}>
            <button type="button" className="pos-back-to-catalog" onClick={() => pos.setMobileTab('catalog')}>
                <Icon name="chevronLeft" size={20} /> Agregar productos
            </button>
            <div className="till-ticket__head">
                <h2 className="till-ticket__title">{editingOrderId ? `Cuenta: ${pos.editingOrderLabel}` : 'Orden nueva'}</h2>
                {editingOrderId && <Button size="sm" variant="plain" leadingIcon="x" onClick={pos.cancelEditingOrder}>Salir</Button>}
                {!editingOrderId && orderItems.length > 0 && <Button size="sm" variant="plain" onClick={() => pos.setOrderItems([])}>Limpiar</Button>}
            </div>
            <div className="till-ticket__scroll">
                {!payingOpenOrderId && <CustomerSection pos={pos} />}
                <div className="pos-order-items till-lines">
                    {editingOrderId && editingOrderItems.length > 0 && (
                        <div className="till-sent">
                            <div className="till-sent__label">Ya en la cuenta</div>
                            {editingOrderItems.map((item, i) => (
                                <div key={item.id || i} className="till-sent__row">
                                    <span>{item.quantity} × {item.name_snapshot}</span>
                                    <span className="tabular">${(item.price_snapshot * item.quantity).toFixed(2)}</span>
                                </div>
                            ))}
                        </div>
                    )}
                    {orderItems.length === 0 ? (
                        <EmptyState compact icon="plus" title={editingOrderId ? 'Agrega productos nuevos' : 'Toca un producto'}
                            description={editingOrderId ? 'Lo nuevo se envía a la misma cuenta.' : 'Aparece aquí y puedes cobrarlo de inmediato.'} />
                    ) : orderItems.map((item) => (
                        <div key={item.lineId} className="order-item till-line">
                            <button type="button" className="till-line__info" onClick={() => pos.openLineEditor(item)}
                                aria-label={`Editar ${item.product.name}: cantidad, notas o quitar`}>
                                <span className="till-line__name">{item.product.name}</span>
                                {composeNotes(item) && <span className="till-line__notes">{composeNotes(item)}</span>}
                                <span className="till-line__price tabular">${(unitPrice(item) * item.quantity).toFixed(2)}</span>
                            </button>
                            <QuantityControl value={item.quantity} label={`Cantidad de ${item.product.name}`}
                                onDecrement={() => pos.updateQuantity(item.lineId, -1)} onIncrement={() => pos.updateQuantity(item.lineId, 1)} />
                        </div>
                    ))}
                </div>
            </div>
            <div className="till-ticket__foot">
                {editingOrderId && !payingOpenOrderId && pos.editingDetailsChanged && (
                    <Button variant="tinted" block onClick={pos.handleSaveOrderDetails} loading={processing}>Guardar cambios del pedido</Button>
                )}
                <div className="till-total">
                    <span>{count} {count === 1 ? 'producto' : 'productos'}</span>
                    <strong className="tabular">${total.toFixed(2)}</strong>
                </div>
                <div className="till-actions">
                    <Button variant="secondary" size="xl" leadingIcon={kitchenEnabled ? 'flame' : 'receipt'} className="pos-action-kitchen"
                        disabled={orderItems.length === 0 || processing} onClick={pos.handleSendToKitchen}>
                        {editingOrderId ? 'Actualizar' : kitchenEnabled ? 'A cocina' : 'Guardar'}
                    </Button>
                    <Button variant="primary" size="xl" leadingIcon="banknote" className="pos-action-pay"
                        disabled={!editingOrderId && orderItems.length === 0} onClick={pos.openPayment}>
                        Cobrar
                    </Button>
                </div>
            </div>
        </div>
    )
}

export function CustomerSection({ pos, nameFirst }: { pos: PosController; nameFirst?: boolean }) {
    const c = pos.customer
    const { serviceType, editingOrderId, dineInEnabled } = pos
    const [open, setOpen] = useState(false)
    const summary = [c.tableNumber.trim(), c.customerPhone.trim() && formatPhone(c.customerPhone)].filter(Boolean).join(' · ')
    // A domicilio o al retomar una cuenta los datos importan: se muestran sin pedirlo.
    const forced = serviceType === 'delivery' || !!editingOrderId
    const expanded = open || forced
    // En «Mi fila» el nombre está siempre a un toque (sin abrir el teclado solo).
    const showName = nameFirst || expanded
    const badPhone = !!c.customerPhone.trim() && !normalizePhone(c.customerPhone)
    const addresses = recentAddresses(c.selectedCustomer)

    const pay = Number(c.payWith.replace(/[$,\s]/g, ''))
    const hasPay = c.payWith.trim() !== '' && Number.isFinite(pay) && pay > 0
    // Al retomar, el cambio se calcula sobre toda la cuenta (lo que ya tenía + lo nuevo).
    const payBase = editingOrderId ? pos.editingBase + pos.total : pos.total
    const change = hasPay ? pay - payBase : 0

    return (
        <div className="till-customer">
            <SegmentedControl<ServiceType> label="Tipo de servicio" value={serviceType} onChange={pos.setServiceType}
                options={[...(dineInEnabled ? [{ value: 'dine_in' as const, label: 'Aquí' }] : []), { value: 'takeaway', label: 'Llevar' }, { value: 'delivery', label: 'Domicilio' }]} />
            {!forced && !nameFirst && (
                <Button variant="plain" leadingIcon="user" className="till-customer__toggle" aria-expanded={expanded} onClick={() => setOpen(!open)}>
                    {summary || (pos.kitchenEnabled ? 'Mesa, nombre o WhatsApp' : 'Cliente o WhatsApp')}
                </Button>
            )}
            {showName && (
                <div className="till-customer__fields">
                    <Input aria-label="Mesa o nombre" placeholder={nameFirst ? 'Nombre (opcional)' : pos.kitchenEnabled ? 'Mesa / nombre' : 'Cliente / cuenta'} autoComplete="off" value={c.tableNumber}
                        onChange={(e) => {
                            c.setTableNumber(e.target.value); c.setCustSearchFor('name')
                            if (c.selectedCustomer && e.target.value !== (c.selectedCustomer.name ?? '')) c.setSelectedCustomer(null)
                        }}
                        onFocus={() => c.setCustSearchFor('name')}
                        onBlur={() => setTimeout(() => c.setCustSearchFor((s) => (s === 'name' ? null : s)), 250)} />
                    {expanded && <Input {...PHONE_KEYPAD_PROPS} maxLength={15} autoComplete="off" placeholder="WhatsApp (opcional)" invalid={badPhone}
                        aria-label="Teléfono del cliente para WhatsApp (opcional)" value={c.customerPhone}
                        onFocus={() => c.setCustSearchFor('phone')}
                        onBlur={() => setTimeout(() => c.setCustSearchFor((s) => (s === 'phone' ? null : s)), 250)}
                        onChange={(e) => {
                            const digits = phoneDigits(e.target.value)
                            c.setCustomerPhone(digits); c.setCustSearchFor('phone')
                            if (c.selectedCustomer && normalizePhone(digits) !== c.selectedCustomer.phone) c.setSelectedCustomer(null)
                        }} />}
                    {nameFirst && !forced && (
                        <Button variant="plain" size="sm" className="till-customer__toggle" aria-expanded={expanded} onClick={() => setOpen(!open)}>
                            {expanded ? 'Ocultar teléfono' : 'Agregar teléfono'}
                        </Button>
                    )}
                </div>
            )}
            {!editingOrderId && c.custSearchFor && c.custHits.length > 0 && (
                <div className="pos-cust-suggest" role="listbox" aria-label="Clientes que coinciden">
                    {c.custHits.map((h) => {
                        const last = recentAddresses(h)[0]
                        return (
                            <button key={h.id} type="button" className="pos-cust-item" role="option" aria-selected={false}
                                onMouseDown={(e) => e.preventDefault()} onClick={() => c.pickCustomer(h)}>
                                <span className="pos-cust-name">{h.name || 'Sin nombre'}</span>
                                <span className="pos-cust-meta">{h.phone ? formatPhone(h.phone) : 'sin teléfono'} · {h.orders_count} {h.orders_count === 1 ? 'pedido' : 'pedidos'}</span>
                                {last && <span className="pos-cust-addr"><Icon name="pin" size={16} className="pos-inline-icon" /> {last.address}</span>}
                            </button>
                        )
                    })}
                </div>
            )}
            {!editingOrderId && c.selectedCustomer && (
                <div className="pos-wa-hint ok"><span><Icon name="user" size={16} className="pos-inline-icon" /> Cliente frecuente · {c.selectedCustomer.orders_count} {c.selectedCustomer.orders_count === 1 ? 'pedido anterior' : 'pedidos anteriores'}</span></div>
            )}
            {c.waState?.enabled && !c.waState.connected && (
                <InlineAlert tone="warning">
                    WhatsApp desconectado: los avisos esperan hasta reconectarlo. {pos.ctxRole === 'OWNER' && <a href="/dashboard/settings/whatsapp">Reconectar</a>}
                </InlineAlert>
            )}
            {c.typedPhone && c.waNumber && c.waNumber.phone === c.typedPhone && c.waNumber.status !== 'unknown' && (
                <div className={`pos-wa-hint ${c.waNumber.status === 'yes' ? 'ok' : c.waNumber.status === 'no' ? 'bad' : ''}`}>
                    <span>
                        {c.waNumber.status === 'checking' && 'Revisando si el número tiene WhatsApp…'}
                        {c.waNumber.status === 'yes' && <><Icon name="check" size={16} className="pos-inline-icon" /> Tiene WhatsApp: le llegarán los avisos del pedido</>}
                        {c.waNumber.status === 'no' && <><Icon name="alert" size={16} className="pos-inline-icon" /> {formatPhone(c.typedPhone)} no tiene WhatsApp. Revisa el número (no le llegarán avisos)</>}
                    </span>
                </div>
            )}
            {serviceType === 'delivery' && (
                <div className="till-delivery">
                    {addresses.length > 0 && (
                        <div className="pos-addr-choices" role="radiogroup" aria-label="Dirección de entrega">
                            {addresses.map((a, i) => ({ a, i })).filter(({ i }) => i < VISIBLE_ADDRESSES || i === c.addrChoice).map(({ a, i }) => (
                                <button key={`${i}-${a.address}`} type="button" role="radio" aria-checked={c.addrChoice === i}
                                    className={`pos-addr-choice ${c.addrChoice === i ? 'active' : ''}`} onClick={() => c.chooseAddress(i)}>
                                    <span className="pos-addr-main"><Icon name="pin" size={16} className="pos-inline-icon" /> {a.address}{i === 0 ? ' (última)' : ''}</span>
                                    {a.reference && <span className="pos-addr-ref">{a.reference}</span>}
                                </button>
                            ))}
                            {addresses.length > VISIBLE_ADDRESSES && (
                                <button type="button" className="pos-addr-choice pos-addr-more" onClick={() => c.setShowAllAddresses(true)}>
                                    <span className="pos-addr-main">Ver todas sus direcciones ({addresses.length})</span>
                                </button>
                            )}
                            <button type="button" role="radio" aria-checked={c.addrChoice === 'new'} className={`pos-addr-choice pos-addr-new ${c.addrChoice === 'new' ? 'active' : ''}`} onClick={() => c.chooseAddress('new')}>
                                <span className="pos-addr-main">Otra dirección</span>
                            </button>
                        </div>
                    )}
                    {(addresses.length === 0 || c.addrChoice === 'new') && (
                        <>
                            <Input placeholder="Dirección de entrega (opcional)" aria-label="Dirección de entrega" autoComplete="off" value={c.deliveryAddress} onChange={(e) => c.setDeliveryAddress(e.target.value)} />
                            <Input placeholder="Referencia: portón negro… (opcional)" aria-label="Referencia para el repartidor" autoComplete="off" value={c.deliveryReference} onChange={(e) => c.setDeliveryReference(e.target.value)} />
                        </>
                    )}
                    <div className="till-delivery__pay">
                        <label htmlFor="pos-pay-with">Paga con</label>
                        <CurrencyInput id="pos-pay-with" placeholder="500" value={c.payWith} onChange={(e) => c.setPayWith(e.target.value)} />
                        <span className={`pos-delivery-change ${hasPay ? (change >= 0 ? 'ok' : 'short') : ''}`}>
                            {!hasPay ? 'Para llevar cambio' : payBase <= 0 ? 'Agrega productos' : change >= 0 ? `Cambio: $${change.toFixed(2)}` : `Faltan: $${Math.abs(change).toFixed(2)}`}
                        </span>
                    </div>
                </div>
            )}
        </div>
    )
}
