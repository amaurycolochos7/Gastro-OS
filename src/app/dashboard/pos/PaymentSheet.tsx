'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { SegmentedControl, CurrencyInput, Input } from '@/components/ui/Field'
import type { PaymentMethod } from '@/lib/types'
import { quickCashAmounts } from './model'
import type { PosController } from './usePosController'

/** Cobro: método, efectivo (vacío = exacto) y un botón con el importe. */
export function PaymentSheet({ pos }: { pos: PosController }) {
    if (!pos.showPaymentModal) return null
    return <Sheet pos={pos} />
}

function Sheet({ pos }: { pos: PosController }) {
    const { payingTotal, paymentMethod, cashReceived, alreadyPaidAmount, payingOrder, payingOpenOrderId, processing } = pos
    const received = cashReceived ? parseFloat(cashReceived) || 0 : payingTotal
    const enough = paymentMethod !== 'cash' || received >= payingTotal
    // El toque que abrió el cobro no puede confirmarlo (las tabletas lentas entregan toques juntos).
    const [armed, setArmed] = useState(false)
    useEffect(() => { const t = setTimeout(() => setArmed(true), 450); return () => clearTimeout(t) }, [])

    return (
        <Modal open onClose={pos.closePayment} dismissable={!processing} size="sm" className="till-pay"
            title={`${alreadyPaidAmount > 0 ? 'Restante' : 'Cobrar'} $${payingTotal.toFixed(2)}`}
            description={payingOrder
                ? `Cuenta ${payingOrder.table_number || payingOrder.folio}${alreadyPaidAmount > 0 ? ` · total $${(payingTotal + alreadyPaidAmount).toFixed(2)}, pagado $${alreadyPaidAmount.toFixed(2)}` : ''}`
                : `${pos.itemCount} ${pos.itemCount === 1 ? 'producto' : 'productos'}`}
            footerStretch
            footer={(
                <Button variant="primary" size="xl" block leadingIcon="check" className="pay-confirm" loading={processing}
                    disabled={!armed || processing || payingTotal <= 0 || !enough} onClick={pos.handlePayment}>
                    Confirmar pago · ${payingTotal.toFixed(2)}
                </Button>
            )}>
            <div className="ui-form">
                <SegmentedControl<PaymentMethod> size="lg" label="Método de pago" value={paymentMethod} onChange={pos.setPaymentMethod}
                    options={[{ value: 'cash', label: 'Efectivo' }, { value: 'card', label: 'Tarjeta' }, { value: 'transfer', label: 'Transferencia' }]} />
                {paymentMethod === 'cash' ? (
                    <>
                        <div className="till-quick" role="group" aria-label="Efectivo recibido">
                            {quickCashAmounts(payingTotal).map((a) => {
                                const exact = Math.abs(a - payingTotal) < 0.005
                                const on = exact ? !cashReceived || parseFloat(cashReceived) === a : parseFloat(cashReceived) === a
                                return (
                                    <Button key={a} size="lg" variant={on ? 'tinted' : 'secondary'} aria-pressed={on} onClick={() => pos.setCashReceived(a.toFixed(2))}>
                                        {exact ? 'Exacto' : `$${a.toFixed(0)}`}
                                    </Button>
                                )
                            })}
                        </div>
                        <CurrencyInput aria-label="Otra cantidad recibida" placeholder="Otra cantidad" value={cashReceived}
                            onChange={(e) => pos.setCashReceived(e.target.value.replace(/[^0-9.]/g, ''))} />
                        <div className={`till-change${enough ? '' : ' is-short'}`} aria-live="polite">
                            <span>{enough ? 'Cambio' : 'Falta'}</span>
                            <strong className="tabular">${Math.abs(received - payingTotal).toFixed(2)}</strong>
                        </div>
                    </>
                ) : (
                    <p className="till-pay__hint">Cobra ${payingTotal.toFixed(2)} {paymentMethod === 'card' ? 'con tarjeta' : 'por transferencia'} y confirma.</p>
                )}
                {!payingOpenOrderId && pos.canDiscount && (
                    <div className="till-discount">
                        <Button variant="plain" leadingIcon="percent" aria-expanded={pos.showDiscountSection} onClick={() => pos.setShowDiscountSection(!pos.showDiscountSection)}>
                            {pos.discountAmount > 0 ? `Descuento: -$${pos.discountAmount.toFixed(2)}` : 'Agregar descuento'}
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
                    </div>
                )}
            </div>
        </Modal>
    )
}
