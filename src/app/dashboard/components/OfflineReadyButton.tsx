'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { Badge, InlineAlert } from '@/components/ui/Feedback'
import { ListGroup, ListRow } from '@/components/ui/Data'
import { useToast } from '@/components/ui/Toast'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { isOnline, onOnlineChange } from '@/lib/offline/net'
import { getReadiness, isReady, prepareOffline, subscribeReadiness, type Readiness } from '@/lib/offline/readiness'

function ago(at: number): string {
    const min = Math.max(0, Math.round((Date.now() - at) / 60_000))
    if (min < 2) return 'hace un momento'
    if (min < 60) return `hace ${min} min`
    const h = Math.round(min / 60)
    if (h < 24) return `hace ${h} ${h === 1 ? 'hora' : 'horas'}`
    const d = Math.round(h / 24)
    return `hace ${d} ${d === 1 ? 'día' : 'días'}`
}

/**
 * «Sin internet» en el menú: muestra si este dispositivo ya guardó todo lo necesario para trabajar sin conexión
 * (la app, las pantallas y el menú del Punto de venta) y permite descargarlo a mano.
 * Normalmente no hace falta: se descarga solo al entrar con internet.
 */
export function OfflineReadyButton() {
    const toast = useToast()
    const { businessId, branchId, userId } = useBusiness()
    const [open, setOpen] = useState(false)
    const [online, setOnline] = useState(true)
    const [r, setR] = useState<Readiness | null>(null)

    useEffect(() => {
        const sync = () => { setR({ ...getReadiness() }); setOnline(isOnline()) }
        sync()
        const a = subscribeReadiness(sync)
        const b = onOnlineChange(sync)
        return () => { a(); b() }
    }, [])

    if (!r || !businessId || !userId) return null

    const ready = isReady(r)
    const status = ready ? 'Listo' : r.running ? 'Descargando…' : 'Pendiente'

    const download = async () => {
        if (!online) { toast.error('Necesitas internet para descargar.'); return }
        const res = await prepareOffline(createClient(), { businessId, branchId, userId }, true)
        if (isReady(res)) toast.success('Listo: ya puedes trabajar sin internet en este dispositivo.')
        else toast.error(res.error || 'No se pudo descargar todo.')
    }

    const row = (title: string, subtitle: string, ok: boolean) => (
        <ListRow
            title={title}
            subtitle={subtitle}
            icon={ok ? 'checkCircle' : 'alertCircle'}
            value={<Badge tone={ok ? 'success' : 'warning'}>{ok ? 'Listo' : 'Falta'}</Badge>}
        />
    )

    return (
        <>
            <button
                type="button"
                className="app-nav__item"
                onClick={() => setOpen(true)}
                title={ready ? 'Este dispositivo ya funciona sin internet' : 'Preparar este dispositivo para trabajar sin internet'}
            >
                <span className="app-nav__icon"><Icon name={online ? 'wifi' : 'wifiOff'} size={20} /></span>
                <span className="app-nav__label">Sin internet · {status}</span>
                <span className="app-nav__short" aria-hidden="true">{ready ? 'Offline' : 'Preparar'}</span>
            </button>
            <Modal
                open={open}
                onClose={() => setOpen(false)}
                size="sm"
                title="Trabajar sin internet"
                description="Este dispositivo guarda la app, tus pantallas y tu menú para seguir vendiendo cuando se va el internet. Se descarga solo cada vez que entras con internet."
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setOpen(false)}>Cerrar</Button>
                        <Button variant="primary" leadingIcon="download" onClick={download} loading={r.running} disabled={!online}>
                            {ready ? 'Descargar de nuevo' : 'Descargar ahora'}
                        </Button>
                    </>
                }
            >
                <ListGroup>
                    {row('La aplicación', 'Todos sus archivos, para que abra sin conexión', r.app)}
                    {row('Las pantallas', 'Punto de venta, órdenes, caja, menú y más', r.pages)}
                    {row('Menú del Punto de venta', 'Productos, extras, turno y clientes frecuentes', r.data)}
                </ListGroup>
                {r.at > 0 && <p className="ui-hint" style={{ marginTop: 'var(--space-3)' }}>Última descarga completa: {ago(r.at)}.</p>}
                {r.error && !r.running && <InlineAlert tone="warning" title="Falta algo por descargar">{r.error}</InlineAlert>}
                {!online && <InlineAlert tone="warning" title="Ahora no hay internet">Conéctate para descargar. Lo que ya está guardado sigue disponible.</InlineAlert>}
                <p className="ui-hint" style={{ marginTop: 'var(--space-3)' }}>
                    Para cobrar sin internet necesitas tener tu turno de caja abierto antes de que se vaya la conexión.
                </p>
            </Modal>
        </>
    )
}
