'use client'

// Diálogos secundarios del POS: personalizar, editar renglón, recoger, direcciones, WhatsApp,
// cancelar, límite del plan y pedido por voz.
import dynamic from 'next/dynamic'
import { Icon } from '@/components/ui/Icon'
import { FormField, Input, QuantityControl, Checkbox } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/Feedback'
import { LimitReachedModal } from '@/components/LimitReachedModal'
import { formatPhone } from '@/lib/whatsapp/phone'
import { recentAddresses } from './model'
import type { PosController } from './usePosController'

// El dictado solo se descarga si se usa (queda guardado para trabajar sin internet).
const VoiceOrderModal = dynamic(() => import('./VoiceOrder').then((m) => m.VoiceOrderModal), { ssr: false })

export function PosDialogs({ pos }: { pos: PosController }) {
    const {
        pickupOrder, setPickupOrder, pickupPoints, pickupSending, sendPickup, showCustomizeModal, customizingProduct, setShowCustomizeModal, confirmAddProduct, extrasFor, customExtraIds, customQuantity, setCustomQuantity, setCustomExtraIds, customNotes, setCustomNotes, lineEdit, lineBeingEdited, setLineEdit, saveLineEdit, splitLineEdit, removeLineEdit, showLimitModal, setShowLimitModal, limitInfo, ctxRole, showVoice, setShowVoice, products, categories, serviceType, dineInEnabled, applyVoiceOrder, customer, waMenuOrder, setWaMenuOrder, handleResendSummary, cancellingOrder, setCancellingOrder, cancelReason, setCancelReason, handleCancelOrder, processing,
    } = pos
    return (
        <>
            <Modal open={!!pickupOrder} onClose={() => setPickupOrder(null)} title="¿Dónde va a recoger?"
                description={pickupOrder ? `Le llega por WhatsApp a ${pickupOrder.customer_name || formatPhone(pickupOrder.customer_phone)}.` : undefined} size="sm">
                <div className="wa-pick-list">
                    {pickupPoints.map(p => (
                        <button key={p.id} type="button" className="wa-pick" disabled={pickupSending !== null}
                            onClick={() => pickupOrder && sendPickup(pickupOrder, p.id)}>
                            <span className="wa-pick__name">{p.name}</span>
                            {p.description && <span className="wa-pick__desc">{p.description}</span>}
                            {pickupSending === p.id && <span className="wa-pick__desc">Enviando…</span>}
                        </button>
                    ))}
                </div>
            </Modal>
            {/* Customize product */}
            <Modal
                open={showCustomizeModal && !!customizingProduct}
                onClose={() => setShowCustomizeModal(false)}
                title={customizingProduct?.name}
                description={customizingProduct ? `$${customizingProduct.price.toFixed(2)} c/u` : undefined}
                size="sm"
                footer={customizingProduct && (
                    <Button variant="primary" size="lg" block onClick={confirmAddProduct}>
                        Agregar · ${((customizingProduct.price + extrasFor(customizingProduct).filter(e => customExtraIds.includes(e.id)).reduce((s, e) => s + e.price, 0)) * customQuantity).toFixed(2)}
                    </Button>
                )}
            >
                {customizingProduct && (
                    <form className="ui-form" onSubmit={(e) => { e.preventDefault(); confirmAddProduct() }}>
                        <div className="pos-customize-qty">
                            <span>Cantidad</span>
                            <QuantityControl
                                size="lg"
                                value={customQuantity}
                                min={1}
                                onDecrement={() => setCustomQuantity(Math.max(1, customQuantity - 1))}
                                onIncrement={() => setCustomQuantity(customQuantity + 1)}
                            />
                        </div>
                        {extrasFor(customizingProduct).length > 0 && (
                            <FormField label="Extras" htmlFor="pos-extra-0">
                                {extrasFor(customizingProduct).map((e, idx) => (
                                    <Checkbox key={e.id} id={`pos-extra-${idx}`} label={e.name}
                                        description={e.price > 0 ? `+$${e.price.toFixed(2)}` : 'Sin costo'}
                                        checked={customExtraIds.includes(e.id)}
                                        onChange={(on) => setCustomExtraIds(on ? [...customExtraIds, e.id] : customExtraIds.filter(x => x !== e.id))} />
                                ))}
                            </FormField>
                        )}
                        <FormField label="Notas para cocina" htmlFor="pos-custom-notes" optional>
                            <Input id="pos-custom-notes" placeholder="Ej. sin cebolla, extra queso" value={customNotes} onChange={e => setCustomNotes(e.target.value)} autoComplete="off" data-autofocus />
                        </FormField>
                        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                    </form>
                )}
            </Modal>

            {/* Editar una línea de la orden (hoja inferior en teléfono) */}
            <Modal
                open={!!lineEdit && !!lineBeingEdited}
                onClose={() => setLineEdit(null)}
                title={lineBeingEdited?.product.name}
                description={lineBeingEdited && lineEdit ? (() => {
                    const unit = lineBeingEdited.product.price + lineEdit.extraIds.reduce((s, id) => s + (extrasFor(lineBeingEdited.product).find(e => e.id === id)?.price ?? (lineBeingEdited.extras || []).find(e => e.id === id)?.price ?? 0), 0)
                    return `$${(unit * Math.max(1, lineEdit.quantity)).toFixed(2)} · $${unit.toFixed(2)} c/u`
                })() : undefined}
                size="sm"
                footer={(
                    <Button variant="primary" size="lg" block onClick={saveLineEdit}>Listo</Button>
                )}
            >
                {lineEdit && lineBeingEdited && (
                    <form className="ui-form" onSubmit={(e) => { e.preventDefault(); saveLineEdit() }}>
                        <div className="pos-customize-qty">
                            <span>Cantidad</span>
                            <QuantityControl
                                size="lg"
                                value={lineEdit.quantity}
                                min={1}
                                onDecrement={() => setLineEdit({ ...lineEdit, quantity: Math.max(1, lineEdit.quantity - 1) })}
                                onIncrement={() => setLineEdit({ ...lineEdit, quantity: lineEdit.quantity + 1 })}
                            />
                        </div>
                        {extrasFor(lineBeingEdited.product).length > 0 && (
                            <FormField label="Extras" htmlFor="pos-line-extra-0">
                                {extrasFor(lineBeingEdited.product).map((e, idx) => (
                                    <Checkbox key={e.id} id={`pos-line-extra-${idx}`} label={e.name}
                                        description={e.price > 0 ? `+$${e.price.toFixed(2)}` : 'Sin costo'}
                                        checked={lineEdit.extraIds.includes(e.id)}
                                        onChange={(on) => setLineEdit({ ...lineEdit, extraIds: on ? [...lineEdit.extraIds, e.id] : lineEdit.extraIds.filter(x => x !== e.id) })} />
                                ))}
                            </FormField>
                        )}
                        <FormField label="Notas para cocina" htmlFor="pos-line-notes" optional>
                            <Input id="pos-line-notes" placeholder="Ej. sin cebolla, extra queso" value={lineEdit.notes}
                                onChange={e => setLineEdit({ ...lineEdit, notes: e.target.value })} autoComplete="off" />
                        </FormField>
                        {lineBeingEdited.quantity > 1 && (
                            <Button type="button" variant="tinted" block onClick={splitLineEdit}>
                                Separar 1 para modificarla sola
                            </Button>
                        )}
                        <Button type="button" variant="danger-tinted" block onClick={removeLineEdit}>
                            Quitar de la orden
                        </Button>
                        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                    </form>
                )}
            </Modal>

            <LimitReachedModal
                open={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                type="orders_day"
                info={limitInfo}
                message="Has alcanzado el máximo de ventas diarias de tu plan."
                showPlanLink={ctxRole === 'OWNER'}
            />

            {/* Pedido por voz */}
            {showVoice && <VoiceOrderModal
                open={showVoice}
                onClose={() => setShowVoice(false)}
                products={products}
                categories={categories}
                defaultService={serviceType}
                dineInEnabled={dineInEnabled}
                onApply={applyVoiceOrder}
            />}

            {/* Todas las direcciones del cliente */}
            <Modal
                open={customer.showAllAddresses}
                onClose={() => customer.setShowAllAddresses(false)}
                title="Direcciones del cliente"
                description={customer.selectedCustomer ? (customer.selectedCustomer.name || formatPhone(customer.selectedCustomer.phone)) : undefined}
                size="sm"
            >
                <div className="pos-addr-list" role="radiogroup" aria-label="Elegir dirección de entrega">
                    {recentAddresses(customer.selectedCustomer).map((a, i) => (
                        <button key={`${i}-${a.address}`} type="button" role="radio" aria-checked={customer.addrChoice === i}
                            className={`pos-addr-choice ${customer.addrChoice === i ? 'active' : ''}`}
                            onClick={() => { customer.chooseAddress(i); customer.setShowAllAddresses(false) }}>
                            <span className="pos-addr-main"><Icon name="pin" size={16} className="pos-inline-icon" /> {a.address}{i === 0 ? ' (última)' : ''}</span>
                            {a.reference && <span className="pos-addr-ref">{a.reference}</span>}
                            {a.last_used_at && (
                                <span className="pos-addr-ref">Usada el {new Date(a.last_used_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                            )}
                        </button>
                    ))}
                </div>
            </Modal>

            {/* WhatsApp de una cuenta abierta */}
            <Modal
                open={!!waMenuOrder}
                onClose={() => setWaMenuOrder(null)}
                title="Enviar por WhatsApp"
                description={waMenuOrder ? `${waMenuOrder.customer_name || waMenuOrder.table_number || `#${waMenuOrder.folio}`} · ${formatPhone(waMenuOrder.customer_phone)}` : undefined}
                size="sm"
            >
                {waMenuOrder && (
                    <div className="pos-wa-options">
                        <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'summary')}>
                            <Icon name="receipt" size={24} />
                            <span className="pos-wa-option__text">
                                <strong>Enviar resumen del pedido</strong>
                                <span>Productos y total actuales de la cuenta</span>
                            </span>
                        </button>
                        {/* Para llevar: avisar que ya puede pasar por su pedido */}
                        {waMenuOrder.service_type === 'takeaway' && (
                            <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'ready')}>
                                <Icon name="bag" size={24} />
                                <span className="pos-wa-option__text">
                                    <strong>Avisar: pedido listo para recoger</strong>
                                    <span>Le llega «tu pedido está listo, ya puedes pasar por él»</span>
                                </span>
                            </button>
                        )}
                        {/* A domicilio: pedido listo, sale en cuanto haya repartidor */}
                        {waMenuOrder.service_type === 'delivery' && (
                            <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'ready_delivery')}>
                                <Icon name="bike" size={24} />
                                <span className="pos-wa-option__text">
                                    <strong>Avisar: pedido listo</strong>
                                    <span>Le llega «ya está listo; te avisamos en cuanto salga a tu domicilio»</span>
                                </span>
                            </button>
                        )}
                        {waMenuOrder.service_type === 'delivery' && (
                            <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'ask_change')}>
                                <Icon name="banknote" size={24} />
                                <span className="pos-wa-option__text">
                                    <strong>Preguntar con cuánto paga</strong>
                                    <span>Para que el repartidor le lleve cambio</span>
                                </span>
                            </button>
                        )}
                    </div>
                )}
            </Modal>

            {/* Cancel order confirmation */}
            <Modal
                open={!!cancellingOrder}
                onClose={() => setCancellingOrder(null)}
                title="Cancelar orden"
                description={cancellingOrder ? `${cancellingOrder.table_number || `#${cancellingOrder.folio}`} · ${cancellingOrder.items.length} ${cancellingOrder.items.length === 1 ? 'producto' : 'productos'} · $${cancellingOrder.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0).toFixed(2)}` : undefined}
                size="sm"
                critical
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setCancellingOrder(null)}>No, volver</Button>
                        <Button variant="danger" onClick={handleCancelOrder} loading={processing} disabled={!cancelReason.trim()}>Sí, cancelar orden</Button>
                    </>
                }
            >
                <form className="ui-form" onSubmit={(e) => { e.preventDefault(); if (cancelReason.trim() && !processing) handleCancelOrder() }}>
                    <InlineAlert tone="warning">La orden se cancela y queda registrada en auditoría. No se puede deshacer.</InlineAlert>
                    <FormField label="Motivo de la cancelación" htmlFor="pos-cancel-reason">
                        <Input id="pos-cancel-reason" placeholder="Ej. el cliente canceló, error de captura" value={cancelReason} onChange={e => setCancelReason(e.target.value)} autoComplete="off" data-autofocus />
                    </FormField>
                    <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                </form>
            </Modal>
        </>
    )
}
