'use client'

import { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { formatPhone } from '@/lib/whatsapp/phone'
import { ticketItemName } from '@/lib/print/item-label'

interface TicketProps {
    businessName: string
    folio: string
    date: string
    cashierName?: string
    serviceType: 'dine_in' | 'takeaway' | 'delivery'
    items: {
        name: string
        quantity: number
        price: number
        notes?: string
        /** Categoría del producto: si el nombre no la dice, se antepone abreviada ("Hamb. Grande"). */
        category?: string | null
    }[]
    subtotal: number
    discountAmount: number
    discountReason?: string
    total: number
    paymentMethod: 'cash' | 'card' | 'transfer'
    cashReceived?: number
    changeAmount?: number
    /** Lo cobrado hasta ahora. Si se omite, el ticket es de una venta ya pagada (como antes). */
    paidAmount?: number
    customerName?: string | null
    customerPhone?: string | null
    deliveryAddress?: string | null
    deliveryReference?: string | null
    /** Con cuánto paga el cliente (pedido por teléfono): el repartidor lleva el cambio. */
    payWith?: number | null
}

export default function TicketPreview({
    businessName,
    folio,
    date,
    cashierName,
    serviceType,
    items,
    subtotal,
    discountAmount,
    discountReason,
    total,
    paymentMethod,
    cashReceived,
    changeAmount,
    paidAmount,
    customerName,
    customerPhone,
    deliveryAddress,
    deliveryReference,
    payWith,
}: TicketProps) {
    const isPaid = paidAmount === undefined || paidAmount >= total - 0.005
    const due = Math.max(0, total - (paidAmount ?? total))
    const change = payWith != null ? payWith - due : null
    const [mounted, setMounted] = useState(false)
    useEffect(() => { setMounted(true) }, [])

    const formatDate = (isoString: string) => {
        const d = new Date(isoString)
        return `${d.toLocaleDateString('es-MX')} ${d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`
    }

    const serviceTypeLabel = {
        dine_in: 'En local',
        takeaway: 'Para llevar',
        delivery: 'Domicilio',
    }[serviceType]

    const paymentMethodLabel = {
        cash: 'Efectivo',
        card: 'Tarjeta',
        transfer: 'Transferencia',
    }[paymentMethod]

    const ticketContent = (
        <div id="ticket-root" style={{ display: 'none' }}>
            <div style={{
                fontFamily: "'Courier New', monospace",
                width: '302px',
                padding: '10px',
                fontSize: '12px',
                lineHeight: '1.25',
                backgroundColor: 'white',
                color: 'black',
            }}>
                {/* Header */}
                <div style={{ textAlign: 'center', borderBottom: '1px dashed #000', paddingBottom: '4px', marginBottom: '4px' }}>
                    <div style={{ fontSize: '16px', fontWeight: 'bold' }}>
                        {businessName}
                    </div>
                </div>

                {/* Info */}
                <div style={{ borderBottom: '1px dashed #000', paddingBottom: '4px', marginBottom: '4px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold' }}>
                        <span>Folio: {folio}</span>
                        <span>{formatDate(date)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{serviceTypeLabel}</span>
                        {cashierName && <span>Atendió: {cashierName}</span>}
                    </div>
                </div>

                {/* Cliente y entrega (pedidos por teléfono) */}
                {(customerName || customerPhone || deliveryAddress || deliveryReference) && (
                    <div style={{ borderBottom: '1px dashed #000', paddingBottom: '4px', marginBottom: '4px' }}>
                        {(customerName || customerPhone) && (
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                <span><b>{customerName || 'Cliente'}</b></span>
                                {customerPhone && <span>Tel: {formatPhone(customerPhone)}</span>}
                            </div>
                        )}
                        {deliveryAddress && <div><b>Entregar en:</b> {deliveryAddress}</div>}
                        {deliveryReference && <div><b>Referencia:</b> {deliveryReference}</div>}
                    </div>
                )}

                {/* Items */}
                <div style={{ borderBottom: '1px dashed #000', paddingBottom: '4px', marginBottom: '4px' }}>
                    {items.map((item, idx) => {
                        const lineTotal = item.price * item.quantity
                        return (
                            <div key={`item-${idx}`} style={{ marginBottom: '2px' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span>{item.quantity}x {ticketItemName(item.name, item.category)}</span>
                                    <span>${lineTotal.toFixed(2)}</span>
                                </div>
                                {item.notes && (
                                    <div style={{ paddingLeft: '20px', fontSize: '10px', color: '#555' }}>
                                        &gt; {item.notes}
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>

                {/* Totals */}
                <div style={{ textAlign: 'right', borderBottom: '1px dashed #000', paddingBottom: '4px', marginBottom: '4px' }}>
                    {discountAmount > 0 && (
                        <>
                            <div>
                                Subtotal: ${subtotal.toFixed(2)}
                            </div>
                            <div>
                                Descuento: -${discountAmount.toFixed(2)}
                            </div>
                            {discountReason && (
                                <div style={{ fontSize: '10px', color: '#555' }}>
                                    ({discountReason})
                                </div>
                            )}
                        </>
                    )}
                    <div style={{ fontSize: '14px', fontWeight: 'bold' }}>
                        TOTAL: ${total.toFixed(2)}
                    </div>
                </div>

                {/* Payment */}
                {isPaid ? (
                    <div style={{ marginBottom: '4px' }}>
                        <div>Método: {paymentMethodLabel}</div>
                        {paymentMethod === 'cash' && cashReceived !== undefined && (
                            <>
                                <div>Recibido: ${cashReceived.toFixed(2)}</div>
                                {changeAmount !== undefined && changeAmount > 0 && <div>Cambio: ${changeAmount.toFixed(2)}</div>}
                            </>
                        )}
                        <div style={{ textAlign: 'center', fontWeight: 'bold', marginTop: '2px' }}>*** PAGADO ***</div>
                    </div>
                ) : (
                    <div style={{ marginBottom: '4px' }}>
                        <div style={{ textAlign: 'center', fontSize: '18px', fontWeight: 'bold', border: '2px solid #000', padding: '2px 0', margin: '2px 0 4px' }}>
                            NO PAGADO
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', fontWeight: 'bold' }}>
                            <span>COBRAR:</span><span>${due.toFixed(2)}</span>
                        </div>
                        {payWith != null && change != null && (
                            <>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span>Paga con:</span><span>${payWith.toFixed(2)}</span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '14px', fontWeight: 'bold' }}>
                                    <span>{change >= 0 ? 'LLEVAR CAMBIO:' : 'FALTAN:'}</span><span>${Math.abs(change).toFixed(2)}</span>
                                </div>
                            </>
                        )}
                    </div>
                )}

                {/* Footer */}
                <div style={{ textAlign: 'center', borderTop: '1px dashed #000', paddingTop: '4px' }}>
                    <div>¡Gracias por su compra!</div>
                </div>
            </div>
        </div>
    )

    if (!mounted) return null
    return createPortal(ticketContent, document.body)
}

