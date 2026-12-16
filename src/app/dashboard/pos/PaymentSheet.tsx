'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { SegmentedControl, CurrencyInput, Input, Checkbox } from '@/components/ui/Field'
import { cashSuggestions, cents, money, shortMoney, whoOf } from '@/lib/pos/queue'
import type { PaymentMethod } from '@/lib/types'
import type { PosController } from './usePosController'

/** Cobro: forma de pago, con cuánto paga y el cambio. Sin turno, primero se abre aquí mismo. */
export function PaymentSheet({ pos }: { pos: PosController }) {
    if (!pos.payTarget) return null
    return pos.cashRegister ? <Sheet pos={pos} /> : <OpenShift pos={pos} />
}

const num = (v: string) => Number(v) || 0
const clean = (v: string) => v.replace(/[^0-9.]/g, '')

/** El toque que abrió la hoja no puede confirmarla (las tabletas lentas entregan toques juntos). */
function useArmed() {
    const [armed, setArmed] = useState(false)
    useEffect(() => { const t = setTimeout(() => setArmed(true), 450); return () => clearTimeout(t) }, [])
    return armed
}

function OpenShift({ pos }: { pos: PosController }) {
    const [amount, setAmount] = useState('')
    const [busy, setBusy] = useState(false)
    const armed = useArmed()
    return (
        <Modal open onClose={pos.closePayment} size="sm" title="Abre tu turno para cobrar"
            description="Tu pedido se queda como está. Al abrir el turno sigues con el cobro." footerStretch
            footer={(
                <Button variant="primary" size="xl" block loading={busy} disabled={!armed || busy || amount === ''}
                    onClick={() => { setBusy(true); void pos.openShift(num(amount)) }}>
                    Abrir turno y seguir
                </Button>
            )}>
            <div className="ui-form">
                <CurrencyInput aria-label="Fondo inicial de caja" placeholder="Fondo con el que empiezas" value={amount} onChange={(e) => setAmount(clean(e.target.value))} />
                <div className="sv-chips" role="group" aria-label="Fondos frecuentes">
                    {[0, 200, 500, 1000].map((v) => (
                        <Button key={v} variant={amount === String(v) ? 'tinted' : 'secondary'} aria-pressed={amount === String(v)} onClick={() => setAmount(String(v))}>{`$${v}`}</Button>
                    ))}
                </div>
            </div>
        </Modal>
    )
}

function Sheet({ pos }: { pos: PosController }) {
    const { payingTotal: due, paymentMethod: method, payingOrder, processing, payTarget } = pos
    const armed = useArmed()
    const [part, setPart] = useState(false)
    const [partValue, setPartValue] = useState('')
    const amount = part ? num(partValue) : due
    /** `for`: importe con el que se capturó lo recibido; si cambia, vale «justo». */
    const [entry, setEntry] = useState<{ value: string; for: number }>({ value: '', for: 0 })
    const typed = entry.value && cents(entry.for) === cents(amount) ? entry.value
        // Pedido a domicilio con «paga con»: el repartidor trae ese billete.
        : entry.value === '' && payingOrder?.pay_with && num(String(payingOrder.pay_with)) >= amount ? String(Number(payingOrder.pay_with)) : ''
    const received = typed ? num(typed) : amount
    const setReceived = (value: string) => setEntry({ value, for: amount })
    const [reference, setReference] = useState('')
    const validAmount = cents(amount) > 0 && cents(amount) <= cents(due)
    const enough = method !== 'cash' || cents(received) >= cents(amount)
    const paid = payingOrder?.paid || 0
    const isDraft = payTarget?.type === 'draft'

    return (
        <Modal open onClose={pos.closePayment} dismissable={!processing} size="sm" className="sv-pay"
            title={`${paid > 0 ? 'Falta' : 'Cobrar'} ${money(due)}`}
            description={payingOrder ? `${whoOf(payingOrder)}${paid > 0 ? ` · ya pagó ${money(paid)}` : ''}` : `${pos.itemCount} ${pos.itemCount === 1 ? 'producto' : 'productos'}`}
            footerStretch
            footer={(
                <Button variant="primary" size="xl" block className="sv-go pay-confirm" loading={processing}
                    disabled={!armed || processing || !validAmount || !enough}
                    onClick={() => void pos.handlePayment(method, amount, method === 'cash' ? received : null, method === 'cash' ? '' : reference, due)}>
                    {method === 'cash' ? `Cobrar ${money(amount)}` : `Sí, ya pagó ${money(amount)}`}
                </Button>
            )}>
            <div className="ui-form">
                <SegmentedControl<PaymentMethod> size="lg" label="Forma de pago" value={method} onChange={pos.setPaymentMethod}
                    options={[{ value: 'cash', label: 'Efectivo' }, { value: 'card', label: 'Tarjeta' }, { value: 'transfer', label: 'Transferencia' }]} />
                {part && (
                    <CurrencyInput aria-label="Cuánto se cobra ahora" placeholder="Cuánto se cobra ahora" value={partValue} onChange={(e) => setPartValue(clean(e.target.value))} />
                )}
                {method === 'cash' ? (
                    <>
                        <span className="sv-muted">¿Con cuánto te paga?</span>
                        <div className="sv-chips" role="group" aria-label="Cantidades rápidas">
                            <Button size="lg" variant={cents(received) === cents(amount) ? 'tinted' : 'secondary'} aria-pressed={cents(received) === cents(amount)} onClick={() => setReceived(amount.toFixed(2))}>{`Justo ${shortMoney(amount)}`}</Button>
                            {cashSuggestions(amount).map((a) => (
                                <Button key={a} size="lg" variant={cents(received) === cents(a) ? 'tinted' : 'secondary'} aria-pressed={cents(received) === cents(a)} onClick={() => setReceived(String(a))}>{shortMoney(a)}</Button>
                            ))}
                        </div>
                        <CurrencyInput aria-label="Otra cantidad recibida" placeholder="Otra cantidad" value={typed} onChange={(e) => setReceived(clean(e.target.value))} />
                        <div className={`sv-change${enough ? '' : ' is-short'}`} aria-live="polite">
                            <span>{enough ? 'Cambio' : 'Faltan'}</span>
                            <strong>{money(Math.abs(cents(received) - cents(amount)) / 100)}</strong>
                        </div>
                    </>
                ) : (
                    <>
                        <p>{method === 'card' ? `Confirma que la terminal aprobó ${money(amount)}.` : `Confirma en tu banco que ya llegaron ${money(amount)}.`}</p>
                        <Input aria-label="Referencia (opcional)" placeholder="Referencia (opcional)" maxLength={40} autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} />
                    </>
                )}
                <Checkbox id="sv-part" label="Cobrar solo una parte" description="Para pagar una parte en efectivo y otra con tarjeta: lo demás queda por cobrar."
                    checked={part} onChange={(on) => { setPart(on); setPartValue('') }} />
                {isDraft && pos.canDiscount && (
                    <>
                        <Button variant="plain" leadingIcon="percent" aria-expanded={pos.showDiscountSection} onClick={() => pos.setShowDiscountSection(!pos.showDiscountSection)}>
                            {pos.discountAmount > 0 ? `Descuento: -${money(pos.discountAmount)}` : 'Agregar descuento'}
                        </Button>
                        {pos.showDiscountSection && (
                            <>
                                <div className="till-discount__row">
                                    <SegmentedControl<'percent' | 'fixed'> label="Tipo de descuento" value={pos.discountType} onChange={pos.setDiscountType}
                                        options={[{ value: 'percent', label: '%' }, { value: 'fixed', label: '$' }]} />
                                    <CurrencyInput aria-label="Descuento" placeholder={pos.discountType === 'percent' ? 'Porcentaje' : 'Monto'} value={pos.discountValue}
                                        onChange={(e) => pos.setDiscountValue(e.target.value)} />
                                </div>
                                <Input aria-label="Motivo del descuento" placeholder="Motivo del descuento (obligatorio)" value={pos.discountReason} onChange={(e) => pos.setDiscountReason(e.target.value)} />
                            </>
                        )}
                    </>
                )}
            </div>
        </Modal>
    )
}
