'use client'

import { useState, useSyncExternalStore } from 'react'
import { Icon } from '@/components/ui/Icon'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'

type FsDoc = Document & {
    webkitFullscreenEnabled?: boolean
    webkitFullscreenElement?: Element | null
    webkitExitFullscreen?: () => void
}
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => void }

const fsDoc = () => document as FsDoc
const isFullscreenNow = () => !!(fsDoc().fullscreenElement || fsDoc().webkitFullscreenElement)

function subscribeFullscreen(cb: () => void) {
    document.addEventListener('fullscreenchange', cb)
    document.addEventListener('webkitfullscreenchange', cb)
    return () => {
        document.removeEventListener('fullscreenchange', cb)
        document.removeEventListener('webkitfullscreenchange', cb)
    }
}

const subscribeNever = () => () => { }

/** false si GastroOS ya corre como app instalada (sin barra del navegador). */
function isNotInstalledApp() {
    const nav = navigator as Navigator & { standalone?: boolean }
    const mq = (q: string) => !!(window.matchMedia && window.matchMedia(q).matches)
    return !(nav.standalone === true || mq('(display-mode: standalone)') || mq('(display-mode: fullscreen)'))
}

/**
 * Pantalla completa (oculta la barra del navegador).
 * - Con Fullscreen API (PC, Android, iPad con iOS 12+): alterna pantalla completa.
 * - Sin ella (iPhone) o si el navegador la rechaza: explica cómo "Agregar a
 *   pantalla de inicio", que en iOS abre GastroOS como app sin barras.
 * - Si ya corre como app instalada, no se muestra.
 */
export function FullscreenButton() {
    // En el servidor: no disponible / no fullscreen (evita desajustes de hidratación).
    const available = useSyncExternalStore(subscribeNever, isNotInstalledApp, () => false)
    const isFs = useSyncExternalStore(subscribeFullscreen, isFullscreenNow, () => false)
    const [showGuide, setShowGuide] = useState(false)

    if (!available) return null

    const toggle = () => {
        const d = fsDoc()
        if (isFullscreenNow()) {
            if (d.exitFullscreen) d.exitFullscreen().catch(() => { })
            else if (d.webkitExitFullscreen) d.webkitExitFullscreen()
            return
        }
        const el = document.documentElement as FsEl
        const enabled = d.fullscreenEnabled || d.webkitFullscreenEnabled
        if (!enabled) { setShowGuide(true); return }
        try {
            if (el.requestFullscreen) {
                el.requestFullscreen().catch(() => setShowGuide(true))
            } else if (el.webkitRequestFullscreen) {
                el.webkitRequestFullscreen()
                // Safari viejo no devuelve promesa: si no entró, mostrar la guía.
                setTimeout(() => { if (!isFullscreenNow()) setShowGuide(true) }, 800)
            } else {
                setShowGuide(true)
            }
        } catch {
            setShowGuide(true)
        }
    }

    const label = isFs ? 'Salir de pantalla completa' : 'Pantalla completa'

    return (
        <>
            <button type="button" onClick={toggle} className="app-nav__item" title={label} aria-label={label}>
                <span className="app-nav__icon"><Icon name={isFs ? 'shrink' : 'expand'} size={20} /></span>
                <span className="app-nav__label">{isFs ? 'Ventana' : 'Pantalla completa'}</span>
                <span className="app-nav__short" aria-hidden="true">{isFs ? 'Ventana' : 'Pantalla'}</span>
            </button>
            <Modal
                open={showGuide}
                onClose={() => setShowGuide(false)}
                title="Pantalla completa"
                description="Este navegador no permite pantalla completa con un botón. Instala GastroOS como app y se abrirá siempre sin la barra del navegador."
                size="sm"
                footer={<Button variant="primary" block onClick={() => setShowGuide(false)}>Entendido</Button>}
            >
                <ol style={{ paddingLeft: 20, lineHeight: 1.7 }}>
                    <li>Toca <strong>Compartir</strong> (cuadro con flecha hacia arriba) en Safari.</li>
                    <li>Elige <strong>Agregar a pantalla de inicio</strong>.</li>
                    <li>Abre GastroOS desde el nuevo icono e inicia sesión una vez.</li>
                </ol>
            </Modal>
        </>
    )
}
