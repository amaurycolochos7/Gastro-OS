'use client'

// Confirmar un cambio (motivo y cómo se devuelve el dinero), cancelar un pedido y «Devuelve $X».
import { useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { Input, SegmentedControl } from '@/components/ui/Field'
import { InlineAlert } from '@/components/ui/Feedback'
import { money, whoOf } from '@/lib/pos/queue'
import { orderTotalOf, type LocalOrder } from '@/lib/offline/pos-ops'
import type { PaymentMethod } from '@/lib/types'
import type { PosController } from './usePosController'

const METHOD: Record<PaymentMethod, string> = { cash: 'efectivo', card: 'tarjeta', transfer: 'transferencia' }
const REASONS = ['El cliente cambió de opinión', 'Se capturó mal', 'Ya no hay', 'Salió mal']
const CANCEL_REASONS = ['El cliente canceló', 'No recogió', 'Se capturó mal', 'Ya no hay']

/** Cómo se regresa el dinero: por el mismo medio con que pagó o en efectivo. */
function refundOptions(o: LocalOrder | null): PaymentMethod[] {
    const used = (o?.payments || []).filter((p) => p.amount > 0).map((p) => p.method)
    const all = used.concat('cash')
    return all.filter((m, i) => all.indexOf(m) === i)
}

function Reason({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
    return (
        <>
            <div className="sv-chips" role="group" aria-label="Motivos frecuentes">
                {options.map((r) => (
                    <Button key={r} size="sm" variant={value === r ? 'tinted' : 'secondary'} aria-pressed={value === r} onClick={() => onChange(r)}>{r}</Button>
                ))}
            </div>
            <Input aria-label="Motivo" placeholder="Motivo" value={value} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
        </>
    )
}

export function EditDialogs({ pos }: { pos: PosController }) {
    return (
        <>
            {pos.confirmEdit && pos.editing && <Confirm pos={pos} />}
            {pos.cancellingOrder && <Cancel pos={pos} order={pos.cancellingOrder} />}
            <Modal open={!!pos.returned} onClose={() => pos.setReturned(null)} size="sm" title="Devuelve al cliente" footerStretch
                footer={<Button variant="primary" size="xl" block onClick={() => pos.setReturned(null)}>Ya lo devolví</Button>}>
                {pos.returned && (
                    <div className="sv-change is-short" role="status">
                        <span>En {METHOD[pos.returned.method]}</span>
                        <strong>{money(pos.returned.amount)}</strong>
                    </div>
                )}
            </Modal>
        </>
    )
}

function Confirm({ pos }: { pos: PosController }) {
    const then = pos.confirmEdit!
    const removes = pos.diff?.remove || []
    const [reason, setReason] = useState(REASONS[0])
    const methods = refundOptions(pos.editingOrder)
    const [method, setMethod] = useState<PaymentMethod>(methods[0])
    return (
        <Modal open onClose={() => pos.setConfirmEdit(null)} size="sm" title="Confirmar el cambio" footerStretch
            footer={(
                <>
                    <Button variant="secondary" size="lg" onClick={() => pos.setConfirmEdit(null)}>Volver</Button>
                    <Button variant="primary" size="lg" loading={pos.processing} disabled={removes.length > 0 && !reason.trim()}
                        onClick={() => void pos.submitEdit(then, reason.trim() || null, pos.toReturn > 0 ? method : null, true)}>
                        {pos.toReturn > 0 ? `Devolver ${money(pos.toReturn)} y guardar` : 'Guardar cambio'}
                    </Button>
                </>
            )}>
            <div className="ui-form">
                {removes.length > 0 && (
                    <ul className="sv-removed">
                        {removes.map((r) => <li key={r.item_id}><span>Ya no: {r.quantity} × {r.name}</span></li>)}
                    </ul>
                )}
                {pos.prepared && removes.length > 0 && (
                    <InlineAlert tone="warning">Ya estaba preparado: lo que quitas queda como merma y no vuelve al inventario.</InlineAlert>
                )}
                {removes.length > 0 && <Reason value={reason} onChange={setReason} options={REASONS} />}
                {pos.toReturn > 0 && (
                    <>
                        <span className="sv-muted">¿Cómo devuelves {money(pos.toReturn)}?</span>
                        <SegmentedControl<PaymentMethod> size="lg" label="Cómo se devuelve" value={method} onChange={setMethod}
                            options={methods.map((m) => ({ value: m, label: m === 'cash' ? 'Efectivo' : m === 'card' ? 'A su tarjeta' : 'Transferencia' }))} />
                    </>
                )}
            </div>
        </Modal>
    )
}

function Cancel({ pos, order }: { pos: PosController; order: LocalOrder }) {
    const paid = order.paid
    const methods = refundOptions(order)
    const [give, setGive] = useState<PaymentMethod | 'keep'>(methods[0])
    const blocked = paid > 0 && !pos.canRefund
    const prepared = ['READY', 'DELIVERED', 'CLOSED'].indexOf(order.status) >= 0
    return (
        <Modal open critical onClose={() => pos.setCancellingOrder(null)} size="sm" title="Cancelar pedido"
            description={`${whoOf(order)} · ${money(orderTotalOf(order))}${paid > 0 ? ` · pagado ${money(paid)}` : ''}`}
            footer={(
                <>
                    <Button variant="secondary" onClick={() => pos.setCancellingOrder(null)}>No, volver</Button>
                    <Button variant="danger" loading={pos.processing} disabled={blocked || !pos.cancelReason.trim()}
                        onClick={() => void pos.handleCancelOrder(paid > 0 ? give : null)}>Sí, cancelar pedido</Button>
                </>
            )}>
            <div className="ui-form">
                {blocked && <InlineAlert tone="warning">Está pagado y no tienes permiso para devolver dinero: pide a un administrador.</InlineAlert>}
                <InlineAlert tone="warning">{prepared ? 'Ya estaba preparado: queda como merma.' : 'Queda registrado. No se puede deshacer.'}</InlineAlert>
                <Reason value={pos.cancelReason} onChange={pos.setCancelReason} options={CANCEL_REASONS} />
                {paid > 0 && !blocked && (
                    <>
                        <span className="sv-muted">¿Qué pasa con los {money(paid)}?</span>
                        <SegmentedControl<PaymentMethod | 'keep'> label="Qué pasa con lo pagado" value={give} onChange={setGive}
                            options={[...methods.map((m) => ({ value: m, label: m === 'cash' ? 'Devolver en efectivo' : m === 'card' ? 'Devolver a tarjeta' : 'Devolver por transferencia' })), { value: 'keep' as const, label: 'No se devuelve' }]} />
                    </>
                )}
            </div>
        </Modal>
    )
}
