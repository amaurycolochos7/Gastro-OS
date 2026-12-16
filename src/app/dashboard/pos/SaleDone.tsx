'use client'

import Link from 'next/link'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import TicketPreview from './TicketPreview'
import { unitPrice, composeNotes } from './model'
import type { PosController } from './usePosController'

const METHOD = { cash: 'efectivo', card: 'tarjeta', transfer: 'transferencia' }

/** Después de cobrar: cambio en grande, imprimir solo si se pide, y los tickets para impresión. */
export function SaleDone({ pos }: { pos: PosController }) {
    const { completedOrder: sale, showConfirmation, printPrompt, reprintOrder, canPrint, printArmed } = pos
    const close = () => { pos.setShowConfirmation(false); pos.setCompletedOrder(null); pos.setMobileTab('catalog') }
    const printSale = () => {
        if (!sale) return
        if (pos.printAgentConfigured) {
            void pos.sendTicketToPrinter(sale.orderId, sale.cashReceived ? { received: sale.cashReceived, change: sale.changeAmount } : undefined, () => window.print())
        } else window.print()
        // Decidido: se cierra (window.print bloquea hasta cerrar el diálogo).
        pos.setShowConfirmation(false); pos.setCompletedOrder(null)
    }
    return (
        <>
            <Modal open={showConfirmation && !!sale} dismissable={false} hideClose size="sm" title={sale ? `Pedido ${sale.number}${sale.who ? ` · ${sale.who}` : ''}` : 'Venta completada'}
                description={sale ? `${sale.folio} · ${new Date(sale.date).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : undefined}
                footerStretch
                footer={(
                    <>
                        {canPrint && <Button variant="secondary" size="xl" leadingIcon="printer" disabled={!printArmed} onClick={printSale}>Imprimir ticket</Button>}
                        <Button variant="primary" size="xl" leadingIcon="plus" onClick={close} data-autofocus>{canPrint ? 'Listo, sin ticket' : 'Listo'}</Button>
                    </>
                )}>
                {sale && (
                    <div className="till-done">
                        {sale.paymentMethod === 'cash' && sale.cashReceived ? (
                            <div className="till-done__big">
                                <span>Entrega de cambio</span>
                                <strong className="tabular">${(sale.changeAmount || 0).toFixed(2)}</strong>
                                <small>Recibido ${sale.cashReceived.toFixed(2)} · Cobrado ${sale.charged.toFixed(2)}</small>
                            </div>
                        ) : (
                            <div className="till-done__big">
                                <span>Pagado con {METHOD[sale.paymentMethod]}</span>
                                <strong className="tabular">${sale.charged.toFixed(2)}</strong>
                            </div>
                        )}
                        {sale.total - sale.charged > 0.004 && <p className="sv-balance is-owed">Falta cobrar ${(sale.total - sale.charged).toFixed(2)}</p>}
                        <ul className="till-done__items">
                            {sale.items.map((i) => (
                                <li key={i.lineId}><span>{i.quantity} × {i.product.name}</span><span className="tabular">${(unitPrice(i) * i.quantity).toFixed(2)}</span></li>
                            ))}
                        </ul>
                        <Link href={`/dashboard/orders?open=${sale.orderId}`} className="till-done__link">Ver orden en detalle</Link>
                    </div>
                )}
            </Modal>

            {/* Tras cobrar un pedido ya guardado: el cambio en grande (nunca se imprime solo) */}
            <Modal open={!!printPrompt} onClose={() => pos.setPrintPrompt(null)} size="sm" title="Cobrado" footerStretch
                description={printPrompt ? `${printPrompt.order.call_number || printPrompt.order.folio} ${printPrompt.order.customer_name || printPrompt.order.table_number || ''}` : undefined}
                footer={printPrompt && (
                    <>
                        {canPrint && (
                            <Button variant="secondary" size="lg" leadingIcon="printer" disabled={!printArmed} onClick={() => {
                                const { order, cash } = printPrompt
                                pos.setPrintPrompt(null)
                                if (pos.printAgentConfigured) void pos.sendTicketToPrinter(order.id, cash, () => { void pos.reprintInBrowser(order) })
                                else void pos.reprintInBrowser(order)
                            }}>Imprimir ticket</Button>
                        )}
                        <Button variant="primary" size="lg" onClick={() => pos.setPrintPrompt(null)}>Listo</Button>
                    </>
                )}>
                {printPrompt && ((printPrompt.cash?.change ?? 0) > 0.004 ? (
                    <div className="till-done__big">
                        <span>Entrega de cambio</span>
                        <strong className="tabular">${(printPrompt.cash?.change ?? 0).toFixed(2)}</strong>
                    </div>
                ) : <p>Pago registrado.</p>)}
            </Modal>

            {sale && (
                <TicketPreview businessName={pos.businessName} folio={sale.folio} date={sale.date} serviceType={sale.serviceType}
                    items={sale.items.map((i) => ({ name: i.product.name, quantity: i.quantity, price: unitPrice(i), notes: composeNotes(i), category: pos.ticketCategory(i.product.id) }))}
                    subtotal={sale.subtotal} discountAmount={sale.discountAmount} discountReason={sale.discountReason} total={sale.total}
                    paymentMethod={sale.paymentMethod} cashReceived={sale.cashReceived} changeAmount={sale.changeAmount} />
            )}
            {reprintOrder && (
                <TicketPreview businessName={pos.businessName} folio={reprintOrder.folio} date={reprintOrder.date} serviceType={reprintOrder.serviceType}
                    items={reprintOrder.items} subtotal={reprintOrder.subtotal} discountAmount={reprintOrder.discountAmount}
                    discountReason={reprintOrder.discountReason} total={reprintOrder.total} paymentMethod={reprintOrder.paymentMethod}
                    paidAmount={reprintOrder.paidAmount} customerName={reprintOrder.customerName} customerPhone={reprintOrder.customerPhone}
                    deliveryAddress={reprintOrder.deliveryAddress} deliveryReference={reprintOrder.deliveryReference} payWith={reprintOrder.payWith} />
            )}
        </>
    )
}
