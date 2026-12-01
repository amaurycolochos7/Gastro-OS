'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { discardFailed, flush, retryFailed, subscribeSync, type SyncState } from '@/lib/offline/outbox'
import { describeOp } from '@/lib/offline/pos-ops'
import { useDialog } from '@/lib/context/DialogContext'

/**
 * Estado de la conexión del POS, solo cuando importa (teléfono: arriba a la derecha, sobre la barra;
 * iPad y computadora: en el encabezado de las cuentas abiertas):
 * - Sin internet (y cuántos cambios esperan subirse).
 * - Subiendo cambios.
 * - Cambios que el servidor rechazó (toca para ver, reintentar o descartar).
 * Con internet y todo subido no se muestra nada.
 */
export function SyncStatus({ online, variant }: { online: boolean; variant: 'float' | 'inline' }) {
    const [sync, setSync] = useState<SyncState | null>(null)
    const [open, setOpen] = useState(false)
    const { confirm } = useDialog()

    useEffect(() => subscribeSync(setSync), [])

    if (!sync) return null
    const failed = sync.failed.length
    if (online && sync.pending === 0 && failed === 0) return null

    let tone = 'offline'
    let text = 'Sin internet'
    if (failed > 0) { tone = 'error'; text = `${failed} sin subir` }
    else if (!online) text = sync.pending > 0 ? `Sin internet · ${sync.pending} por subir` : 'Sin internet'
    else { tone = 'syncing'; text = `Subiendo ${sync.pending}…` }

    return (
        <>
            <button
                type="button"
                className={`pos-sync pos-sync--${variant} pos-sync--${tone}`}
                onClick={() => (failed > 0 ? setOpen(true) : void flush())}
                title={failed > 0 ? 'Ver cambios que no se pudieron subir'
                    : !online ? 'Puedes seguir vendiendo: todo se sube solo al volver el internet' : 'Subiendo cambios hechos sin internet'}
                aria-live="polite"
            >
                <Icon name={failed > 0 ? 'alertCircle' : !online ? 'wifiOff' : 'refresh'} size={16} />
                <span>{text}</span>
            </button>
            <Modal
                open={open}
                onClose={() => setOpen(false)}
                size="sm"
                title="Cambios sin subir"
                description="El servidor no aceptó estos cambios hechos sin internet. Revisa el motivo: puedes reintentar o descartarlos."
                footer={
                    <>
                        <Button variant="plain" onClick={() => setOpen(false)}>Cerrar</Button>
                        <Button variant="primary" onClick={() => { void retryFailed(); setOpen(false) }}>Reintentar</Button>
                    </>
                }
            >
                <ul className="pos-sync-list">
                    {sync.failed.map((r) => (
                        <li key={r.seq}>
                            <div>
                                <strong>{describeOp(r.op)}</strong>
                                <span>{r.error || 'Error desconocido'}</span>
                            </div>
                            <Button variant="plain" size="sm" onClick={async () => {
                                const ok = await confirm({ title: 'Descartar cambio', message: `"${describeOp(r.op)}" no se guardará en el servidor. ¿Descartarlo?`, confirmText: 'Descartar', variant: 'danger' })
                                if (ok) await discardFailed(r.seq)
                            }}>Descartar</Button>
                        </li>
                    ))}
                </ul>
            </Modal>
        </>
    )
}
