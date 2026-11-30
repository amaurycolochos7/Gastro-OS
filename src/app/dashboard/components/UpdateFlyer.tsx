'use client'

import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Feedback'
import { Icon, type IconName } from '@/components/ui/Icon'
import { useBusiness } from '@/lib/context/BusinessContext'

const FLYER_KEY = 'gastro_update_print_v2'
const MAX_VIEWS = 3

const FEATURES: { icon: IconName; title: string; text: string }[] = [
    { icon: 'receipt', title: 'Tickets de venta', text: 'Al cobrar, eliges si imprimir el ticket de la orden.' },
    { icon: 'refresh', title: 'Reimpresión', text: 'Reimprime tickets de órdenes pagadas desde el punto de venta.' },
    { icon: 'banknote', title: 'Corte de caja', text: 'Imprime el resumen financiero al cerrar tu caja.' },
]

/** Aviso de novedades (máx. 3 veces). Lectura de almacenamiento protegida: puede no estar disponible. */
export default function UpdateFlyer() {
    const { role } = useBusiness()
    const [show, setShow] = useState(false)

    useEffect(() => {
        try {
            const raw = localStorage.getItem(FLYER_KEY)
            const count = raw ? parseInt(raw, 10) : 0
            if (count < MAX_VIEWS) {
                // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura única al montar
                setShow(true)
                localStorage.setItem(FLYER_KEY, String(count + 1))
            }
        } catch { /* sin almacenamiento: no se muestra */ }
    }, [])

    const dismiss = () => setShow(false)
    const dismissForever = () => {
        try { localStorage.setItem(FLYER_KEY, String(MAX_VIEWS)) } catch { /* ignorar */ }
        setShow(false)
    }

    const canConfigure = role === 'OWNER' || role === 'ADMIN'

    return (
        <Modal
            open={show}
            onClose={dismiss}
            size="sm"
            title={<span className="flyer-title"><Badge tone="accent">Nuevo</Badge> Impresión de tickets</span>}
            description="Conecta tu impresora térmica y imprime desde cualquier dispositivo."
            footer={
                <>
                    <Button variant="plain" onClick={dismissForever}>No volver a mostrar</Button>
                    {canConfigure
                        ? <ButtonLink href="/dashboard/settings/printing" variant="primary" onClick={dismiss}>Configurar impresora</ButtonLink>
                        : <Button variant="primary" onClick={dismiss}>Entendido</Button>}
                </>
            }
        >
            <ul className="flyer-features">
                {FEATURES.map(f => (
                    <li key={f.title}>
                        <span className="flyer-features__icon" aria-hidden="true"><Icon name={f.icon} size={20} /></span>
                        <span>
                            <strong>{f.title}</strong>
                            <span>{f.text}</span>
                        </span>
                    </li>
                ))}
            </ul>
            <p className="ui-hint" style={{ marginTop: 'var(--space-4)' }}>
                Funciona mejor con impresoras térmicas de 80 mm conectadas por USB a una computadora con Windows.
            </p>
        </Modal>
    )
}
