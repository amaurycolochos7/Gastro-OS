// Almacén del dispositivo (IndexedDB) para trabajar sin internet.
// - kv: copias de lo último que se bajó (menú, caja, cuentas abiertas, clientes).
// - outbox: cambios hechos sin conexión, en orden, esperando subirse.
// Si IndexedDB no está disponible (modo privado, navegador viejo), se usa memoria: la app
// sigue funcionando, solo que sin conservar nada al recargar.

import type { PosOp } from './pos-ops'

export type OutboxRecord = {
    seq?: number
    businessId: string
    op: PosOp
    createdAt: string
    status: 'pending' | 'failed'
    attempts: number
    error?: string
}

const DB_NAME = 'gastroos-offline'
const DB_VERSION = 1

let dbPromise: Promise<IDBDatabase | null> | null = null
const memKv = new Map<string, unknown>()
const memOutbox = new Map<number, OutboxRecord>()
let memSeq = 0

function openDb(): Promise<IDBDatabase | null> {
    if (dbPromise) return dbPromise
    dbPromise = new Promise((resolve) => {
        try {
            if (typeof indexedDB === 'undefined') { resolve(null); return }
            const req = indexedDB.open(DB_NAME, DB_VERSION)
            req.onupgradeneeded = () => {
                const db = req.result
                if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
                if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true })
            }
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => resolve(null)
            req.onblocked = () => resolve(null)
        } catch {
            resolve(null)
        }
    })
    return dbPromise
}

function run<T>(store: 'kv' | 'outbox', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
    return openDb().then((db) => new Promise<T | undefined>((resolve, reject) => {
        if (!db) { reject(new Error('no-idb')); return }
        let result: T | undefined
        try {
            const tx = db.transaction(store, mode)
            const req = fn(tx.objectStore(store))
            if (req) req.onsuccess = () => { result = req.result as T }
            tx.oncomplete = () => resolve(result)
            tx.onerror = () => reject(tx.error || new Error('idb'))
            tx.onabort = () => reject(tx.error || new Error('idb-abort'))
        } catch (e) {
            reject(e)
        }
    }))
}

export async function kvGet<T>(key: string): Promise<T | null> {
    try {
        const v = await run<T>('kv', 'readonly', (s) => s.get(key))
        return v === undefined ? null : v
    } catch {
        return (memKv.get(key) as T) ?? null
    }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
    memKv.set(key, value)
    try { await run('kv', 'readwrite', (s) => s.put(value, key)) } catch { /* queda en memoria */ }
}

/** Quita copias viejas (más de maxAgeMs) y, si quedan más de maxCount, las más antiguas. Solo las que empiezan con prefix. */
export async function kvPrune(prefix: string, maxAgeMs: number, maxCount: number): Promise<void> {
    const now = Date.now()
    const age = (v: unknown) => (v && typeof (v as { t?: unknown }).t === 'number' ? (v as { t: number }).t : 0)
    try {
        const db = await openDb()
        if (!db) throw new Error('no-idb')
        const keep: { key: string; t: number }[] = []
        await new Promise<void>((resolve) => {
            const tx = db.transaction('kv', 'readwrite')
            const req = tx.objectStore('kv').openCursor()
            req.onsuccess = () => {
                const cur = req.result
                if (!cur) return
                const key = String(cur.key)
                if (key.indexOf(prefix) === 0) {
                    const t = age(cur.value)
                    if (now - t > maxAgeMs) cur.delete()
                    else keep.push({ key, t })
                }
                cur.continue()
            }
            tx.oncomplete = () => resolve()
            tx.onerror = () => resolve()
            tx.onabort = () => resolve()
        })
        if (keep.length > maxCount) {
            const drop = keep.sort((a, b) => a.t - b.t).slice(0, keep.length - maxCount).map((k) => k.key)
            await run('kv', 'readwrite', (s) => { for (const k of drop) s.delete(k) })
        }
    } catch { /* ignorar */ }
    memKv.forEach((v, k) => { if (k.indexOf(prefix) === 0 && now - age(v) > maxAgeMs) memKv.delete(k) })
}

/** Borra las copias (no la cola de cambios pendientes: esos datos todavía no están en el servidor). */
export async function kvClear(): Promise<void> {
    memKv.clear()
    try { await run('kv', 'readwrite', (s) => s.clear()) } catch { /* ignorar */ }
}

export async function outboxAdd(rec: OutboxRecord): Promise<void> {
    try {
        await run('outbox', 'readwrite', (s) => s.add(rec))
    } catch {
        memSeq += 1
        memOutbox.set(memSeq, { ...rec, seq: memSeq })
    }
}

export async function outboxAll(): Promise<OutboxRecord[]> {
    try {
        const rows = await run<OutboxRecord[]>('outbox', 'readonly', (s) => s.getAll())
        return (rows || []).sort((a, b) => (a.seq || 0) - (b.seq || 0))
    } catch {
        return Array.from(memOutbox.values()).sort((a, b) => (a.seq || 0) - (b.seq || 0))
    }
}

export async function outboxPut(rec: OutboxRecord): Promise<void> {
    if (rec.seq == null) return
    try { await run('outbox', 'readwrite', (s) => s.put(rec)) } catch { memOutbox.set(rec.seq, rec) }
}

export async function outboxDelete(seq: number | undefined): Promise<void> {
    if (seq == null) return
    try { await run('outbox', 'readwrite', (s) => s.delete(seq)) } catch { memOutbox.delete(seq) }
}

/** Pide al navegador no borrar estos datos cuando falte espacio (Android/Chrome). */
export function requestPersistentStorage(): void {
    try {
        const st = (navigator as Navigator & { storage?: { persist?: () => Promise<boolean> } }).storage
        if (st && typeof st.persist === 'function') st.persist().catch(() => undefined)
    } catch { /* ignorar */ }
}

/** id v4 (Safari 12 no tiene crypto.randomUUID). */
export function newId(): string {
    const b = new Uint8Array(16)
    const c = typeof crypto !== 'undefined' ? crypto : null
    if (c && typeof c.getRandomValues === 'function') c.getRandomValues(b)
    else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
    b[6] = (b[6] & 0x0f) | 0x40
    b[8] = (b[8] & 0x3f) | 0x80
    const h: string[] = []
    for (let i = 0; i < 16; i++) h.push((b[i] + 0x100).toString(16).slice(1))
    return `${h.slice(0, 4).join('')}-${h.slice(4, 6).join('')}-${h.slice(6, 8).join('')}-${h.slice(8, 10).join('')}-${h.slice(10).join('')}`
}
