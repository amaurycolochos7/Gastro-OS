'use client'

import { Modal } from '@/components/ui/Overlay'
import { Button, ButtonLink } from '@/components/ui/Button'
import { ProgressBar } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { getLimitLabel, LimitResult, LimitType } from '@/lib/limits'

/**
 * Aviso único de "límite del plan alcanzado" (POS, Menú, Equipo).
 * Solo informa: no cambia límites ni planes.
 */
export function LimitReachedModal({
    open,
    onClose,
    type,
    info,
    message = 'Has alcanzado el máximo de tu plan actual.',
    showPlanLink,
}: {
    open: boolean
    onClose: () => void
    type: LimitType
    info: LimitResult | null
    message?: string
    /** Solo el propietario puede abrir "Mi plan". */
    showPlanLink?: boolean
}) {
    return (
        <Modal
            open={open && !!info}
            onClose={onClose}
            size="sm"
            title="Límite del plan alcanzado"
            footer={
                <>
                    {showPlanLink && <ButtonLink href="/dashboard/settings/plan" variant="secondary">Ver mi plan</ButtonLink>}
                    <Button variant="primary" onClick={onClose} data-autofocus>Entendido</Button>
                </>
            }
        >
            {info && (
                <div className="limit-reached">
                    <span className="limit-reached__icon" aria-hidden="true"><Icon name="ban" size={28} /></span>
                    <p className="limit-reached__title">Límite de {getLimitLabel(type)}</p>
                    <p className="limit-reached__text">{message}</p>
                    <div className="limit-reached__meter">
                        <span className="tabular">{info.current} de {info.limit}</span>
                        <ProgressBar value={Math.min(info.current, info.limit)} max={Math.max(1, info.limit)} label={`Uso de ${getLimitLabel(type)}`} usage />
                    </div>
                    <p className="limit-reached__help">Contacta soporte para ampliar tu plan.</p>
                </div>
            )}
        </Modal>
    )
}
