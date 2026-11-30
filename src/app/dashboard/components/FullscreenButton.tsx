'use client'

import { useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'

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

const IconExpand = (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
        <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
    </svg>
)
const IconShrink = (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="4 14 10 14 10 20" /><polyline points="20 10 14 10 14 4" />
        <line x1="14" y1="10" x2="21" y2="3" /><line x1="3" y1="21" x2="10" y2="14" />
    </svg>
)

/**
 * Pantalla completa (oculta la barra del navegador).
 * - Con Fullscreen API (PC, Android, iPad con iOS 12+): alterna pantalla completa.
 * - Sin ella (iPhone) o si el navegador la rechaza: explica cómo "Agregar a
 *   pantalla de inicio", que en iOS abre GastroOS como app sin barras.
 * - Si ya corre como app instalada, no se muestra.
 */
export function FullscreenButton({ variant }: { variant: 'sidebar' | 'drawer' }) {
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

    const guide = showGuide && createPortal(
        <div className="modal-overlay" onClick={() => setShowGuide(false)} style={{ zIndex: 1000 }}>
            <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: 420 }}>
                <div className="modal-header">
                    <h2 className="modal-title">Pantalla completa</h2>
                    <button className="btn-close" onClick={() => setShowGuide(false)}>×</button>
                </div>
                <div className="modal-body">
                    <p style={{ marginBottom: 12 }}>
                        Este navegador no permite pantalla completa con un botón. Instala GastroOS como app
                        y se abrirá siempre sin la barra del navegador:
                    </p>
                    <ol style={{ paddingLeft: 20, lineHeight: 1.7 }}>
                        <li>Toca el botón <strong>Compartir</strong> (cuadro con flecha ↑) de Safari.</li>
                        <li>Elige <strong>Agregar a pantalla de inicio</strong>.</li>
                        <li>Abre GastroOS desde el nuevo icono e inicia sesión una vez.</li>
                    </ol>
                    <button className="btn btn-primary w-full" style={{ marginTop: 16 }} onClick={() => setShowGuide(false)}>
                        Entendido
                    </button>
                </div>
            </div>
        </div>,
        document.body
    )

    if (variant === 'drawer') {
        return (
            <>
                <button onClick={toggle} className="mobile-drawer-link">
                    <span className="mobile-drawer-icon">{isFs ? IconShrink : IconExpand}</span>
                    <span className="mobile-drawer-label">{label}</span>
                </button>
                {guide}
            </>
        )
    }

    return (
        <>
            <button
                onClick={toggle}
                className="sidebar-link w-full"
                style={{ border: 'none', background: 'none', cursor: 'pointer' }}
                title={label}
                aria-label={label}
            >
                <span className="sidebar-icon">{isFs ? IconShrink : IconExpand}</span>
                <span className="sidebar-label">{label}</span>
            </button>
            {guide}
        </>
    )
}
