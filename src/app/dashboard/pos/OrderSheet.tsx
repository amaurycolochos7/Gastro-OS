'use client'

// «Más» de un pedido: todo lo que no es el siguiente paso.
import { Modal } from '@/components/ui/Overlay'
import { balanceOf, buildQueue, money, whoOf } from '@/lib/pos/queue'
import { formatPhone } from '@/lib/whatsapp/phone'
import { nextStep } from './QueuePanel'
import type { PosController } from './usePosController'

function Act({ label, hint, onClick }: { label: string; hint?: string; onClick: () => void }) {
    return (
        <button type="button" className="pv-sheet-act" onClick={onClick}>
            {label}{hint && <small>{hint}</small>}
        </button>
    )
}

export function OrderSheet({ pos, id, onClose }: { pos: PosController; id: string | null; onClose: () => void }) {
    const o = pos.openOrders.find((x) => x.id === id) || (pos.editingOrder && pos.editingOrder.id === id ? pos.editingOrder : null)
    if (!o) return null
    const run = (fn: () => void) => () => { onClose(); fn() }
    const due = balanceOf(o)
    const editingThis = pos.editingOrderId === o.id
    const delivery = o.service_type === 'delivery'
    const step = nextStep(pos, o)
    const first = buildQueue(pos.openOrders).waiting[0]
    const back = o.status === 'READY' && o.dispatched_at ? 'Regresar: todavía no sale'
        : o.status === 'READY' && pos.canPrepare ? 'Regresar a Preparando'
            : o.status === 'DELIVERED' && pos.canPrepare ? 'Regresar a Listos' : null
    const wa = (kind: 'summary' | 'ask_change' | 'ready' | 'ready_delivery') => run(() => void pos.handleResendSummary(o, kind))

    return (
        <Modal open onClose={onClose} size="sm" title={`Pedido ${whoOf(o)}`} description={o.folio}>
            <div className="pv-sheet">
                {back && !editingThis && <Act label={back} onClick={run(() => void pos.stepBack(o))} />}
                {!editingThis && <Act label="Cambiar pedido o datos" hint="Productos, nombre, WhatsApp, llevar o domicilio" onClick={run(() => pos.startEdit(o))} />}
                {!editingThis && due > 0 && step?.tone !== 'money' && <Act label={`Cobrar ahora ${money(due)}`} onClick={run(() => pos.openPaymentFor(o.id))} />}
                {o.status === 'READY' && due > 0 && !(delivery && !o.dispatched_at) && <Act label="Entregar y cobrar después" onClick={run(() => void pos.deliver(o))} />}
                {o.status === 'OPEN' && first && first.id !== o.id && <Act label="Hacer primero" onClick={run(() => void pos.moveFirst(o, first))} />}
                {pos.canPrint && <Act label={due > 0 ? 'Imprimir ticket (no pagado)' : 'Reimprimir ticket'} onClick={run(() => void pos.handleReprintFromSidebar(o))} />}
                {o.customer_phone && !!pos.customer.waState?.enabled ? (
                    <>
                        <h3 className="pv-lab">WhatsApp · {formatPhone(o.customer_phone)}</h3>
                        <Act label="Enviar resumen del pedido" hint="Productos y total actuales" onClick={wa('summary')} />
                        {!delivery && <Act label="Avisar: listo para recoger" onClick={wa('ready')} />}
                        {delivery && <Act label="Avisar: pedido listo" hint="«Va en camino» se manda al tocar «Ya salió»" onClick={wa('ready_delivery')} />}
                        {delivery && <Act label="Preguntar con cuánto paga" onClick={wa('ask_change')} />}
                        {pos.pickupPoints.length > 0 && !delivery && <Act label="Avisar dónde recoger" onClick={run(() => pos.setPickupOrder(o))} />}
                    </>
                ) : !o.customer_phone && !editingThis && <Act label="Agregar número de WhatsApp" onClick={run(() => pos.startEdit(o))} />}
                {pos.canCancel && o.status !== 'CANCELLED'
                    ? <button type="button" className="pv-cancel" onClick={run(() => pos.openCancel(o))}>Cancelar pedido</button>
                    : <p className="pv-empty">Para cancelar pide a un administrador.</p>}
            </div>
        </Modal>
    )
}
