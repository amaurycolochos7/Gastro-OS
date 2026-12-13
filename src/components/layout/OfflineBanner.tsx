'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { InlineAlert } from '@/components/ui/Feedback'
import { Button, ButtonLink } from '@/components/ui/Button'
import { isOnline, onOnlineChange } from '@/lib/offline/net'
import { clearSavedNotice, isShowingSaved, subscribeStale } from '@/lib/offline/read-cache'

function ago(since: number): string {
    const min = Math.max(0, Math.round((Date.now() - since) / 60_000))
    if (min < 2) return 'hace un momento'
    if (min < 60) return `hace ${min} min`
    const h = Math.round(min / 60)
    if (h < 24) return `hace ${h} h`
    return `hace ${Math.round(h / 24)} d`
}

/**
 * Aviso de los módulos sin internet: lo que se ve es la última información guardada en el dispositivo.
 * Al volver el internet ofrece actualizar (no recarga solo para no perder lo que se esté escribiendo).
 */
export function OfflineBanner({ floating }: { floating?: boolean }) {
    const pathname = usePathname() || ''
    const [online, setOnline] = useState(true)
    const [saved, setSaved] = useState<{ stale: boolean; since: number }>({ stale: false, since: 0 })

    useEffect(() => {
        const sync = () => { setOnline(isOnline()); setSaved(isShowingSaved()) }
        sync()
        const a = onOnlineChange(sync)
        const b = subscribeStale(sync)
        return () => { a(); b() }
    }, [])

    // Al cambiar de pantalla, lo que se pida otra vez ya viene de la red (o se vuelve a marcar).
    useEffect(() => { clearSavedNotice() }, [pathname])

    if (pathname.indexOf('/dashboard/pos') === 0) return null
    if (online && !saved.stale) return null
    const cls = floating ? 'app-offline app-offline--float' : 'app-offline'
    if (!online) {
        return (
            <div className={cls}>
                <InlineAlert
                    tone="warning"
                    title="Sin internet"
                    action={floating ? undefined : <ButtonLink href="/dashboard/pos" variant="secondary" size="sm">Ir al Punto de venta</ButtonLink>}
                >
                    {floating ? 'Se ve lo último guardado. Para cambiar el estado de un pedido necesitas internet.' : saved.stale
                        ? `Estás viendo la última información guardada en este dispositivo (${ago(saved.since)}). `
                        : 'Estás viendo la última información guardada en este dispositivo; lo que no se haya abierto antes con internet puede faltar. '}
                    {floating ? '' : 'Para guardar cambios en esta pantalla necesitas conexión. En el Punto de venta sí puedes vender sin internet.'}
                </InlineAlert>
            </div>
        )
    }
    return (
        <div className={cls}>
            <InlineAlert
                tone="info"
                title="Volvió el internet"
                action={<Button variant="primary" size="sm" onClick={() => window.location.reload()}>Actualizar</Button>}
            >
                Esta pantalla aún muestra información guardada ({ago(saved.since)}). Actualiza para ver lo más reciente.
            </InlineAlert>
        </div>
    )
}
