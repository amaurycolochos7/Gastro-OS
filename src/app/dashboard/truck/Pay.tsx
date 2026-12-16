'use client'

// Cobro en la misma pantalla: cuenta, forma de pago, recibido y cambio. El efectivo arranca en «Exacto».
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { CurrencyInput, Input, SegmentedControl } from '@/components/ui/Field'
import { balanceOf, cashSuggestions, cents, keypad, money, nameOf, shortMoney, whoOf } from '@/lib/truck/queue'
import { orderTotalOf } from '@/lib/offline/pos-ops'
import type { PaymentMethod } from '@/lib/types'
import { composeNotes, unitPrice } from '../pos/model'
import type { Truck } from './useTruck'

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del']

export function Pay({ t }: { t: Truck }) {
    const { pos, target } = t
    const order = target.type === 'order' ? pos.openOrders.find((o) => o.id === target.id) || null : null
    const due = order ? balanceOf(order) : pos.total
    const who = order ? whoOf(order) : pos.customer.tableNumber.trim() || 'Pedido nuevo'
    const [method, setMethod] = useState<PaymentMethod>('cash')
    const [reference, setReference] = useState('')
    /** `for`: importe con el que se capturó; si la cuenta cambia, hay que volver a capturar. */
    const [entry, setEntry] = useState<{ value: string; preset: boolean; for: number }>(() => ({ value: due.toFixed(2), preset: true, for: due }))
    const stale = cents(entry.for) !== cents(due)
    const value = stale ? '' : entry.value
    const received = value ? Number(value) || 0 : 0
    const enough = method !== 'cash' || (!!value && cents(received) >= cents(due))
    // El toque que abrió el cobro no puede confirmarlo (las tabletas lentas entregan toques juntos).
    const [armed, setArmed] = useState(false)
    useEffect(() => { const id = setTimeout(() => setArmed(true), 450); return () => clearTimeout(id) }, [])

    const set = (v: string, preset = false) => setEntry({ value: v, preset, for: due })
    const choose = (m: PaymentMethod) => { setMethod(m); setReference(''); set(due.toFixed(2), true) }
    const confirm = () => t.confirmPay(method, method === 'cash' ? received : null, method === 'cash' ? '' : reference, due)
    const back = () => (order ? t.openDetail(order.id) : t.setView('sell'))
    const leave = () => (order ? t.openDetail(order.id) : void t.savePending())
    const preset = (amount: number) => !stale && entry.preset && cents(received) === cents(amount)

    const lines = order
        ? order.items.map((i, k) => ({ key: i.id || String(k), qty: i.quantity, name: i.name_snapshot, note: i.notes, total: i.price_snapshot * i.quantity }))
        : pos.orderItems.map((i) => ({ key: i.lineId, qty: i.quantity, name: i.product.name, note: composeNotes(i), total: unitPrice(i) * i.quantity }))

    return (
        <div className="tk-pay">
            <section className="tk-pay__bill" aria-label="Cuenta">
                <button type="button" className="tk-back tk-back--always" onClick={back}>‹ {order ? 'Volver al pedido' : 'Corregir pedido'}</button>
                <h1>{order ? nameOf(order) || who : who}</h1>
                <ul className="tk-items">
                    {lines.map((l) => (
                        <li key={l.key}>
                            <span className="tk-items__qty num">{l.qty} ×</span>
                            <span className="tk-items__name">{l.name}{l.note && <span className="tk-items__note">{l.note}</span>}</span>
                            <span className="tk-items__price num">{money(l.total)}</span>
                        </li>
                    ))}
                </ul>
                <div className="tk-sum">
                    <span>{order && order.paid > 0 ? `Falta de ${money(orderTotalOf(order))}` : 'Total'}</span>
                    <strong className="num">{money(due)}</strong>
                </div>
                {!order && pos.canDiscount && (
                    <div className="tk-discount">
                        <Button variant="plain" aria-expanded={pos.showDiscountSection} onClick={() => pos.setShowDiscountSection(!pos.showDiscountSection)}>
                            {pos.discountAmount > 0 ? `Descuento −${money(pos.discountAmount)}` : 'Descuento'}
                        </Button>
                        {pos.showDiscountSection && (
                            <>
                                <SegmentedControl<'percent' | 'fixed'> label="Tipo de descuento" value={pos.discountType} onChange={pos.setDiscountType}
                                    options={[{ value: 'percent', label: '%' }, { value: 'fixed', label: '$' }]} />
                                <CurrencyInput aria-label="Descuento" value={pos.discountValue} onChange={(e) => pos.setDiscountValue(e.target.value)} />
                                <Input aria-label="Motivo del descuento" placeholder="Motivo (obligatorio)" value={pos.discountReason} onChange={(e) => pos.setDiscountReason(e.target.value)} />
                            </>
                        )}
                    </div>
                )}
            </section>

            <section className="tk-pay__tender" aria-label="Forma de pago">
                <div className="tk-pay__scroll">
                    <SegmentedControl<PaymentMethod> size="lg" label="Forma de pago" value={method} onChange={choose}
                        options={[{ value: 'cash', label: 'Efectivo' }, { value: 'card', label: 'Tarjeta' }, { value: 'transfer', label: 'Transferencia' }]} />
                    {method === 'cash' ? (
                        <>
                            <div className="tk-screen" aria-live="polite">
                                <label>
                                    <span>Recibí</span>
                                    <span className="tk-screen__input num">$<input className="num" inputMode="none" aria-label="Efectivo recibido" value={value} placeholder="0"
                                        onChange={(e) => { const v = e.target.value.replace(/[^0-9.]/g, ''); if (/^\d{0,6}(\.\d{0,2})?$/.test(v)) set(v) }} /></span>
                                </label>
                                <div>
                                    <span>{enough ? 'Cambio' : 'Faltan'}</span>
                                    <strong className="num">{money(Math.abs(cents(received) - cents(due)) / 100)}</strong>
                                </div>
                            </div>
                            {stale && <p className="tk-warn">El total cambió a {money(due)}. Captura otra vez lo que recibiste.</p>}
                            <div className="tk-quick" role="group" aria-label="Cantidades rápidas">
                                <button type="button" aria-pressed={preset(due)} onClick={() => set(due.toFixed(2), true)}>Exacto</button>
                                {cashSuggestions(due).map((a) => (
                                    <button key={a} type="button" className="num" aria-pressed={preset(a)} onClick={() => set(String(a), true)}>{shortMoney(a)}</button>
                                ))}
                            </div>
                            <div className="tk-keys" role="group" aria-label="Teclado de importes">
                                {KEYS.map((k) => (
                                    <button key={k} type="button" className="num" onClick={() => set(keypad(value, k, entry.preset && !stale))}
                                        aria-label={k === 'del' ? 'Borrar' : undefined}>{k === 'del' ? 'Borrar' : k}</button>
                                ))}
                            </div>
                        </>
                    ) : (
                        <div className="tk-pay__check">
                            <p>{method === 'card' ? `Revisa que la terminal diga aprobado por ${money(due)}.` : `Revisa en tu banco que ya llegaron ${money(due)}.`}</p>
                            <label className="tk-pay__ref">
                                <span>Referencia (opcional)</span>
                                <Input value={reference} maxLength={40} autoComplete="off" onChange={(e) => setReference(e.target.value)} />
                            </label>
                            <p className="tk-warn">{method === 'card' ? 'Si la rechazó o tienes duda, déjalo por cobrar.' : 'Si todavía no aparece, déjalo por cobrar.'}</p>
                        </div>
                    )}
                </div>
                <div className="tk-pay__foot">
                    {method !== 'cash' && <Button variant="secondary" size="xl" block onClick={leave}>Dejar por cobrar</Button>}
                    <Button variant="primary" size="xl" block className="tk-main" loading={pos.processing} disabled={!armed || !enough || due <= 0} onClick={confirm}>
                        {method === 'card' ? `Terminal aprobada ${money(due)}` : method === 'transfer' ? `Ya recibí ${money(due)}` : `Cobrar ${money(due)}`}
                    </Button>
                </div>
            </section>
        </div>
    )
}

export function Paid({ t }: { t: Truck }) {
    const r = t.receipt
    if (!r) return null
    const order = t.pos.openOrders.find((o) => o.id === r.orderId)
    return (
        <div className="tk-paidview">
            <h1>{r.who}</h1>
            <dl>
                <dt>Total</dt><dd className="num">{money(r.total)}</dd>
                <dt>Recibido</dt><dd className="num">{money(r.received || 0)}</dd>
            </dl>
            <div className="tk-change" role="status">
                <span>Dar cambio</span>
                <strong className="num">{money(r.change)}</strong>
            </div>
            {t.pos.canPrint && (
                <Button variant="secondary" size="xl" block onClick={() => t.pos.sendTicketToPrinter(r.orderId, { received: r.received ?? undefined, change: r.change })}>Imprimir ticket</Button>
            )}
            {r.ready && order && t.canSell ? (
                <>
                    <Button variant="primary" size="xl" block className="tk-main" onClick={() => t.deliver(order)}>Cambio dado, entregar pedido</Button>
                    <Button variant="secondary" size="xl" block onClick={t.goQueue}>Cambio dado, entregar después</Button>
                </>
            ) : (
                <Button variant="primary" size="xl" block className="tk-main" onClick={t.goQueue}>Cambio entregado</Button>
            )}
        </div>
    )
}
