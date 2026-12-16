// Cola de cambios hechos sin internet y su envío automático al volver la conexión.
// - Se suben en orden. Si falla por red, se detiene y reintenta después (no se pierde nada).
// - Si el servidor rechaza un cambio (p. ej. la caja ya se cerró), ese cambio y los siguientes de la
//   misma orden quedan "con error" para revisarlos; los de otras órdenes siguen subiendo.

import type { SupabaseClient } from '@supabase/supabase-js'
import { outboxAdd, outboxAll, outboxDelete, outboxPut, type OutboxRecord } from './store'
import { isCashOp, opOrderId, runOpRemote, OpError, type PosOp } from './pos-ops'
import { holdReadCache, releaseReadCache } from './read-cache'
import { isOnline, markOffline, markOnline, onOnlineChange, startNetWatch, withTimeout } from './net'

export type SyncState = {
    pending: number
    failed: OutboxRecord[]
    syncing: boolean
    /** Último error pasajero (p. ej. "sin conexión"), solo informativo. */
    lastError: string | null
}

let state: SyncState = { pending: 0, failed: [], syncing: false, lastError: null }
const listeners = new Set<(s: SyncState) => void>()
const syncedListeners = new Set<(r: { folios: Record<string, string> }) => void>()
const failedListeners = new Set<(r: { op: PosOp; error: string }) => void>()
let client: SupabaseClient | null = null
let running = false
let again = false
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retryDelay = 5000
let started = false

/** Un cambio hecho sin internet que tarda más de esto en subir NO avisa al cliente por WhatsApp. */
export const LATE_NOTICE_MS = 5 * 60_000

function emit(patch: Partial<SyncState>) {
    state = { ...state, ...patch }
    listeners.forEach((l) => { try { l(state) } catch { /* ignorar */ } })
}

export function getSyncState(): SyncState {
    return state
}

export function subscribeSync(l: (s: SyncState) => void): () => void {
    listeners.add(l)
    l(state)
    return () => { listeners.delete(l) }
}

/** Se llama cuando se subieron cambios (para recargar la lista desde el servidor). */
export function onSynced(l: (r: { folios: Record<string, string> }) => void): () => void {
    syncedListeners.add(l)
    return () => { syncedListeners.delete(l) }
}

/** Se llama cuando el servidor rechaza un cambio (para avisar con un mensaje de error). */
export function onSyncFailed(l: (r: { op: PosOp; error: string }) => void): () => void {
    failedListeners.add(l)
    return () => { failedListeners.delete(l) }
}

export async function refreshSyncState(): Promise<OutboxRecord[]> {
    const all = await outboxAll()
    emit({ pending: all.filter((r) => r.status === 'pending').length, failed: all.filter((r) => r.status === 'failed') })
    return all
}

/** Operaciones aún no subidas de un negocio, en orden (para mostrarlas encima de lo del servidor). */
export async function pendingOps(businessId: string): Promise<PosOp[]> {
    const all = await outboxAll()
    return all.filter((r) => r.businessId === businessId).map((r) => r.op)
}

export async function enqueue(op: PosOp, businessId: string): Promise<void> {
    await outboxAdd({ businessId, op, createdAt: new Date().toISOString(), status: 'pending', attempts: 0 })
    // El conteo se actualiza por detrás: quien guarda no espera.
    void refreshSyncState()
    scheduleFlush(isOnline() ? 0 : 3000)
}

/** Espera a que los cambios de una orden terminen de subirse (p. ej. antes de imprimir su ticket). */
export async function waitOrderSynced(orderId: string, ms: number): Promise<boolean> {
    const end = Date.now() + ms
    for (;;) {
        const all = await outboxAll()
        if (!all.some((r) => r.status === 'pending' && opOrderId(r.op) === orderId)) return true
        if (Date.now() >= end) return false
        await new Promise((res) => setTimeout(res, 250))
    }
}

/**
 * ¿Este cambio debe ir a la cola en vez de directo al servidor? Sí, si hay cambios pendientes
 * (se suben en orden) o si la misma orden tiene un cambio con error.
 */
export async function mustQueue(orderId: string): Promise<boolean> {
    const all = await outboxAll()
    return all.some((r) => r.status === 'pending' || opOrderId(r.op) === orderId)
}

/**
 * Sube lo pendiente y espera a que termine (hasta `ms`). Para el corte: las ventas hechas sin internet
 * tienen que estar en el servidor antes de calcular lo que debe haber en caja.
 */
export async function syncAll(businessId: string, ms: number): Promise<{ pending: number; failed: number }> {
    const end = Date.now() + ms
    for (;;) {
        const all = (await outboxAll()).filter((r) => r.businessId === businessId)
        const pending = all.filter((r) => r.status === 'pending').length
        const failed = all.filter((r) => r.status === 'failed').length
        if (pending === 0 || Date.now() >= end || !isOnline()) return { pending, failed }
        void flush()
        await new Promise((res) => setTimeout(res, 400))
    }
}

export async function hasPending(): Promise<boolean> {
    const all = await outboxAll()
    return all.length > 0
}

export async function retryFailed(): Promise<void> {
    const all = await outboxAll()
    for (const r of all) if (r.status === 'failed') await outboxPut({ ...r, status: 'pending', error: undefined })
    await refreshSyncState()
    scheduleFlush(0)
}

export async function discardFailed(seq: number | undefined): Promise<void> {
    await outboxDelete(seq)
    await refreshSyncState()
    syncedListeners.forEach((l) => { try { l({ folios: {} }) } catch { /* ignorar */ } })
}

function scheduleFlush(ms: number) {
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = setTimeout(() => { retryTimer = null; void flush() }, ms)
}

/** Negocios donde la sesión actual puede escribir. null = no se pudo saber (sin red): se reintenta. */
async function myBusinesses(supabase: SupabaseClient): Promise<string[] | null> {
    try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) return []
        const { data, error } = await withTimeout(
            supabase.from('business_memberships').select('business_id').eq('user_id', session.user.id).eq('status', 'active'), 10_000)
        return error ? null : (data || []).map((m: { business_id: string }) => m.business_id)
    } catch {
        return null
    }
}

export async function flush(): Promise<void> {
    if (!client) return
    if (running) { again = true; return }
    running = true
    holdReadCache() // las lecturas de la subida (totales, folios) siempre deben ser reales, nunca una copia
    const folios: Record<string, string> = {}
    let uploaded = 0
    let stoppedByNetwork = false
    let waitingAccount = false
    try {
        const all = await outboxAll()
        if (!all.some((r) => r.status === 'pending')) return
        emit({ syncing: true })
        // Solo se sube lo que ESTA sesión puede subir. Sin sesión, con el usuario desactivado o con una cuenta
        // de otro negocio, las ventas se quedan pendientes (no se marcan con error ni se pierden).
        const allowed = await myBusinesses(client)
        if (allowed === null) { stoppedByNetwork = true; return }
        const blocked = new Set(all.filter((r) => r.status === 'failed').map((r) => opOrderId(r.op)))
        for (const rec of all) {
            if (rec.status !== 'pending') continue
            const orderId = opOrderId(rec.op)
            if (allowed.indexOf(rec.businessId) < 0) {
                waitingAccount = true
                continue
            }
            if (blocked.has(orderId)) {
                await outboxPut({ ...rec, status: 'failed', error: 'Depende de un cambio anterior de la misma orden que no se pudo subir' })
                continue
            }
            try {
                // El corte (y su reporte) solo corren cuando TODAS las ventas anteriores ya subieron.
                if ((rec.op.kind === 'close_register' || rec.op.kind === 'report') &&
                    all.some((x) => x.status === 'failed' && x.businessId === rec.businessId && (x.seq || 0) < (rec.seq || 0) && !isCashOp(x.op))) {
                    throw new OpError('Hay ventas que no se pudieron subir. Revísalas antes de cerrar el turno.', false)
                }
                const late = Date.now() - Date.parse(rec.createdAt) > LATE_NOTICE_MS ? rec.createdAt : null
                const r = await runOpRemote(client, rec.op, late)
                if (r.folio) folios[orderId] = r.folio
                await outboxDelete(rec.seq)
                // Choque sin daño (fila o datos cambiados en otro equipo): se avisa y no frena lo demás.
                if (r.conflict) failedListeners.forEach((l) => { try { l({ op: rec.op, error: r.conflict as string }) } catch { /* ignorar */ } })
                uploaded += 1
                markOnline()
            } catch (e) {
                const err = e instanceof OpError ? e : new OpError(String((e as Error)?.message || e), true)
                if (err.transient) {
                    stoppedByNetwork = true
                    await outboxPut({ ...rec, attempts: rec.attempts + 1 })
                    emit({ lastError: err.message })
                    if (/fetch|network|Load failed|timeout/i.test(err.message)) markOffline()
                    break
                }
                blocked.add(orderId)
                await outboxPut({ ...rec, status: 'failed', attempts: rec.attempts + 1, error: err.message })
                failedListeners.forEach((l) => { try { l({ op: rec.op, error: err.message }) } catch { /* ignorar */ } })
            }
        }
        if (!stoppedByNetwork) {
            retryDelay = 5000
            emit({ lastError: waitingAccount ? 'Hay ventas guardadas que esta cuenta no puede subir: entra con un usuario con acceso a ese negocio.' : null })
        }
    } finally {
        releaseReadCache()
        running = false
        const all = await refreshSyncState()
        emit({ syncing: false })
        if (uploaded) syncedListeners.forEach((l) => { try { l({ folios }) } catch { /* ignorar */ } })
        if (again) { again = false; scheduleFlush(0) }
        else if (stoppedByNetwork || (!waitingAccount && all.some((r) => r.status === 'pending'))) {
            scheduleFlush(retryDelay)
            retryDelay = Math.min(retryDelay * 2, 60_000)
        }
    }
}

/** Arranca el envío automático (una vez por pestaña). */
export function startSync(supabase: SupabaseClient): void {
    client = supabase
    if (started || typeof window === 'undefined') return
    started = true
    startNetWatch()
    onOnlineChange((on) => { if (on) { retryDelay = 5000; scheduleFlush(500) } })
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleFlush(300) })
    void refreshSyncState().then((all) => { if (all.some((r) => r.status === 'pending')) scheduleFlush(1000) })
}
