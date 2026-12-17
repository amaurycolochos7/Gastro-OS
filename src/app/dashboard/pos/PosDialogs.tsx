'use client'

// Diálogos secundarios del POS: dónde recoger, límite del plan, pedido por voz y direcciones.
import dynamic from 'next/dynamic'
import { Icon } from '@/components/ui/Icon'
import { Modal } from '@/components/ui/Overlay'
import { LimitReachedModal } from '@/components/LimitReachedModal'
import { formatPhone } from '@/lib/whatsapp/phone'
import { recentAddresses } from './model'
import type { PosController } from './usePosController'

// El dictado solo se descarga si se usa (queda guardado para trabajar sin internet).
const VoiceOrderModal = dynamic(() => import('./VoiceOrder').then((m) => m.VoiceOrderModal), { ssr: false })

export function PosDialogs({ pos }: { pos: PosController }) {
    const {
        pickupOrder, setPickupOrder, pickupPoints, pickupSending, sendPickup, showLimitModal, setShowLimitModal, limitInfo, ctxRole,
        showVoice, setShowVoice, products, categories, serviceType, dineInEnabled, applyVoiceOrder, customer,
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


        </>
    )
}
