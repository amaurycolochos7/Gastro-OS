// Lectura sin internet para todos los módulos (excepto el Punto de venta, que tiene su propio guardado).
//
// Se conecta al cliente de datos (lib/supabase/client.ts):
// - Con internet: cada consulta de LECTURA sale normal y su respuesta se guarda en el dispositivo.
// - Sin internet (o si la red falla / tarda demasiado): se responde con la última copia guardada y se
//   avisa que lo que se ve es información guardada.
// - Los CAMBIOS (insertar, actualizar, borrar) nunca se guardan ni se simulan aquí: sin internet fallan
//   igual que siempre, para no inventar datos. El POS sí sube sus cambios con su propia cola.
//
// Seguridad: la copia se guarda por usuario (se toma de su sesión) y se borra al cerrar sesión.

import { isOnline, markOffline, markOnline } from './net'
import { kvGet, kvPrune, kvSet } from './store'

const PREFIX = 'rc:'
const MAX_BODY_CHARS = 1_500_000
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const MAX_ENTRIES = 400
const NET_TIMEOUT_MS = 12_000
/** Lecturas que viajan como RPC (POST) y son solo consulta. */
const READ_RPC = /\/rest\/v1\/rpc\/(get_sales_report)(\?|$)/

type Entry = {
    t: number
    status: number
    statusText: string
    headers: [string, string][]
    body: string
}

// ── Aviso "estás viendo información guardada" ──
let stale = false
let oldestServed = 0
const listeners = new Set<() => void>()
function emit() { listeners.forEach((l) => { try { l() } catch { /* ignorar */ } }) }

export function subscribeStale(l: () => void): () => void {
    listeners.add(l)
    return () => { listeners.delete(l) }
}
export function isShowingSaved(): { stale: boolean; since: number } {
    return { stale, since: oldestServed }
}
/** Se llama al cambiar de pantalla: lo que se pida de nuevo ya viene de la red (o se volverá a marcar). */
export function clearSavedNotice(): void {
    if (!stale) return
    stale = false
    oldestServed = 0
    emit()
}

// ── Pausa durante la subida de cambios del POS (sus lecturas deben ser siempre reales) ──
let holds = 0
export function holdReadCache(): void { holds += 1 }
export function releaseReadCache(): void { holds = Math.max(0, holds - 1) }

function uidFrom(headers: Headers): string {
    try {
        const tok = (headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
        const part = tok.split('.')[1]
        if (!part) return 'anon'
        const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: string }
        return String(json.sub || 'anon')
    } catch {
        return 'anon'
    }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('timeout')), ms)
        p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
    })
}

function fromEntry(e: Entry): Response {
    const h = new Headers(e.headers)
    h.set('x-gos-saved', String(e.t))
    // 204/205/304 no admiten cuerpo
    const noBody = e.status === 204 || e.status === 205 || e.status === 304
    return new Response(noBody ? null : e.body, { status: e.status, statusText: e.statusText, headers: h })
}

function serveSaved(e: Entry): Response {
    stale = true
    oldestServed = oldestServed ? Math.min(oldestServed, e.t) : e.t
    emit()
    return fromEntry(e)
}

let writes = 0
async function store(key: string, res: Response): Promise<void> {
    try {
        const body = await res.text()
        if (body.length > MAX_BODY_CHARS) return
        const headers: [string, string][] = []
        for (const name of ['content-type', 'content-range']) {
            const v = res.headers.get(name)
            if (v) headers.push([name, v])
        }
        const entry: Entry = { t: Date.now(), status: res.status, statusText: res.statusText, headers, body }
        await kvSet(key, entry)
        writes += 1
        if (writes % 25 === 0) void kvPrune(PREFIX, MAX_AGE_MS, MAX_ENTRIES)
    } catch { /* sin espacio o sin almacén: se sigue sin copia */ }
}

/** fetch del cliente de datos: lecturas con copia local; todo lo demás pasa sin tocar. */
export function offlineReadFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const pass = () => fetch(input as RequestInfo, init)
    try {
        if (typeof window === 'undefined' || holds > 0) return pass()
        // El Punto de venta tiene su propio guardado y detecta la falta de internet por los errores de red.
        if (location.pathname.indexOf('/dashboard/pos') === 0) return pass()

        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
        if (url.indexOf('/rest/v1/') < 0) return pass()
        const method = String(init?.method || (typeof input !== 'string' && !(input instanceof URL) ? (input as Request).method : 'GET')).toUpperCase()
        const isRpcRead = method === 'POST' && READ_RPC.test(url)
        if (method !== 'GET' && method !== 'HEAD' && !isRpcRead) return pass()

        const headers = new Headers(init?.headers || (typeof input !== 'string' && !(input instanceof URL) ? (input as Request).headers : undefined))
        const body = isRpcRead && typeof init?.body === 'string' ? init.body : ''
        const key = `${PREFIX}${uidFrom(headers)}:${method}:${url}:${headers.get('accept') || ''}:${headers.get('prefer') || ''}:${headers.get('range') || ''}:${body}`

        return (async () => {
            const offlineNow = !isOnline() || (typeof navigator !== 'undefined' && navigator.onLine === false)
            if (offlineNow) {
                const hit = await kvGet<Entry>(key)
                if (hit) return serveSaved(hit)
                return pass() // sin copia: falla como siempre (la pantalla muestra su estado vacío/error)
            }
            const net = pass()
            const keep = (res: Response) => {
                if (res.ok) { markOnline(); void store(key, res.clone()) }
                return res
            }
            try {
                return keep(await withTimeout(net, NET_TIMEOUT_MS))
            } catch (e) {
                const slow = e instanceof Error && e.message === 'timeout'
                const hit = await kvGet<Entry>(key)
                if (hit) {
                    if (!slow) markOffline()
                    else void net.then(keep, () => undefined)
                    return serveSaved(hit)
                }
                if (slow) return net.then(keep) // red lenta y sin copia: esperar la respuesta real
                throw e
            }
        })()
    } catch {
        return pass()
    }
}
