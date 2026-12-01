// ¿Hay conexión? navigator.onLine dice "sin red" con certeza, pero "con red" puede mentir (wifi sin
// internet). Por eso, cuando una petición falla por red, se marca sin conexión y se prueba cada
// pocos segundos con /api/ping hasta que responda.

type Listener = (online: boolean) => void

let online = typeof navigator === 'undefined' ? true : navigator.onLine !== false
const listeners = new Set<Listener>()
let probeTimer: ReturnType<typeof setTimeout> | null = null
let started = false

export function isOnline(): boolean {
    return online
}

export function onOnlineChange(l: Listener): () => void {
    listeners.add(l)
    return () => { listeners.delete(l) }
}

function set(v: boolean) {
    if (v === online) return
    online = v
    listeners.forEach((l) => { try { l(v) } catch { /* ignorar */ } })
    if (!v) scheduleProbe(4000)
}

export function markOnline(): void { set(true) }

/** Una petición falló por red: se pasa a modo sin conexión y se empieza a probar. */
export function markOffline(): void { set(false) }

function scheduleProbe(ms: number) {
    if (probeTimer || typeof window === 'undefined') return
    probeTimer = setTimeout(async () => {
        probeTimer = null
        if (online) return
        if (await probe()) set(true)
        else scheduleProbe(10_000)
    }, ms)
}

export async function probe(): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
    try {
        const r = await withTimeout(fetch(`/api/ping?t=${Date.now()}`, { cache: 'no-store' }), 5000)
        return r.ok
    } catch {
        return false
    }
}

export function startNetWatch(): void {
    if (started || typeof window === 'undefined') return
    started = true
    window.addEventListener('online', () => { probe().then((ok) => { if (ok) set(true); else scheduleProbe(5000) }) })
    window.addEventListener('offline', () => set(false))
    if (!online) scheduleProbe(4000)
}

export function withTimeout<T>(p: PromiseLike<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('timeout')), ms)
        Promise.resolve(p).then(
            (v) => { clearTimeout(t); resolve(v) },
            (e) => { clearTimeout(t); reject(e) },
        )
    })
}

/**
 * ¿El error es pasajero (sin red, servidor caído, sesión por renovar)? Entonces se reintenta.
 * Si no (permiso, dato inválido, regla del negocio), reintentar no sirve.
 */
export function isTransientError(error: { message?: string; code?: string } | null | undefined, status?: number): boolean {
    if (!error) return false
    if (status === 0 || status === 401 || status === 408 || status === 429 || (status != null && status >= 500)) return true
    const m = String(error.message || '')
    return /Failed to fetch|NetworkError|Load failed|Network request failed|network|timeout|ECONN|fetch/i.test(m) && !error.code
}
