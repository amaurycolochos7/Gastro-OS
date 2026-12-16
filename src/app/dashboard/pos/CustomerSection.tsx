'use client'

import { useState } from 'react'
import { Icon } from '@/components/ui/Icon'
import { Button } from '@/components/ui/Button'
import { Input, CurrencyInput, SegmentedControl, PHONE_KEYPAD_PROPS, phoneDigits } from '@/components/ui/Field'
import { InlineAlert } from '@/components/ui/Feedback'
import { normalizePhone, formatPhone } from '@/lib/whatsapp/phone'
import { recentAddresses, VISIBLE_ADDRESSES, type ServiceType } from './model'
import type { PosController } from './usePosController'

/** Cliente y servicio. El nombre está siempre a un toque; el teléfono busca y registra solo. */
export function CustomerSection({ pos }: { pos: PosController }) {
    const c = pos.customer
    const { serviceType, editingOrderId, dineInEnabled } = pos
    const [open, setOpen] = useState(false)
    const summary = [c.tableNumber.trim(), c.customerPhone.trim() && formatPhone(c.customerPhone)].filter(Boolean).join(' · ')
    // A domicilio o al modificar un pedido los datos importan: se muestran sin pedirlo.
    const forced = serviceType === 'delivery' || !!editingOrderId
    const expanded = open || forced
    const badPhone = !!c.customerPhone.trim() && !normalizePhone(c.customerPhone)
    const addresses = recentAddresses(c.selectedCustomer)

    const pay = Number(c.payWith.replace(/[$,\s]/g, ''))
    const hasPay = c.payWith.trim() !== '' && Number.isFinite(pay) && pay > 0
    const payBase = editingOrderId ? pos.toCharge : pos.total
    const change = hasPay ? pay - payBase : 0

    return (
        <div className="till-customer">
            <SegmentedControl<ServiceType> label="Tipo de servicio" value={serviceType} onChange={pos.setServiceType}
                options={[...(dineInEnabled ? [{ value: 'dine_in' as const, label: 'Aquí' }] : []), { value: 'takeaway', label: 'Llevar' }, { value: 'delivery', label: 'Domicilio' }]} />
            <div className="till-customer__fields">
                    <Input aria-label="Mesa o nombre" placeholder={dineInEnabled ? 'Mesa o nombre (opcional)' : 'Nombre (opcional)'} autoComplete="off" value={c.tableNumber}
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
                    {!forced && (
                        <Button variant="plain" size="sm" className="till-customer__toggle" aria-expanded={expanded} onClick={() => setOpen(!open)}>
                            {expanded ? 'Ocultar teléfono' : c.customerPhone.trim() ? summary : 'Buscar o agregar teléfono'}
                        </Button>
                    )}
            </div>
            {c.custSearchFor && c.custHits.length > 0 && (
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
            {c.selectedCustomer && (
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
