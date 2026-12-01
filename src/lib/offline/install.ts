// Instalar GastroOS como app. Chrome/Edge (Android, Windows) ofrecen el aviso "Instalar"; el
// script de arranque (app/layout.tsx) lo guarda en window.__gosBIP para lanzarlo desde un botón.
// iPhone/iPad no tienen ese aviso: se instala con Compartir → "Agregar a inicio".

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
type W = Window & { __gosBIP?: BIPEvent | null }

const listeners = new Set<() => void>()
let watching = false

function notify() { listeners.forEach((l) => { try { l() } catch { /* ignorar */ } }) }

export function watchInstall(l: () => void): () => void {
    listeners.add(l)
    if (!watching && typeof window !== 'undefined') {
        watching = true
        window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); (window as W).__gosBIP = e as BIPEvent; notify() })
        window.addEventListener('appinstalled', () => { (window as W).__gosBIP = null; notify() })
    }
    return () => { listeners.delete(l) }
}

export function canPromptInstall(): boolean {
    return typeof window !== 'undefined' && !!(window as W).__gosBIP
}

export async function promptInstall(): Promise<boolean> {
    const ev = typeof window !== 'undefined' ? (window as W).__gosBIP : null
    if (!ev) return false
    try {
        await ev.prompt()
        const choice = await ev.userChoice
        ;(window as W).__gosBIP = null
        notify()
        return choice.outcome === 'accepted'
    } catch {
        return false
    }
}

export function isStandalone(): boolean {
    if (typeof window === 'undefined') return false
    try {
        if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true
    } catch { /* ignorar */ }
    return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function isIos(): boolean {
    if (typeof navigator === 'undefined') return false
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1)
}
