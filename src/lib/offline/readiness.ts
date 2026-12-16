// «Listo para trabajar sin internet»: baja por adelantado TODO lo que la app necesita en este dispositivo
// (archivos de la app, pantallas y datos del Punto de venta) en vez de esperar a que se visite cada pantalla.
// Corre solo al entrar con internet (OfflineSupport) y a mano desde el botón «Sin internet» del menú.

import type { SupabaseClient } from '@supabase/supabase-js'
import { isOnline } from './net'
import { hasPosBase, warmPosData } from './pos-base'

export const MODULE_PAGES = [
    '/dashboard/pos', '/dashboard/truck', '/dashboard', '/dashboard/orders', '/dashboard/kitchen', '/dashboard/cash',
    '/dashboard/menu', '/dashboard/menu/recipes', '/dashboard/inventory', '/dashboard/reports', '/dashboard/audit',
    '/dashboard/settings/business', '/dashboard/settings/team', '/dashboard/settings/printing',
    '/dashboard/settings/whatsapp', '/dashboard/settings/plan',
]

const KEY = 'gos_offline_ready'
const RERUN_MS = 20 * 60_000        // la app se vuelve a revisar como máximo cada 20 min (solo baja lo que falte)
const DATA_EVERY_MS = 6 * 60 * 60_000 // el menú se vuelve a bajar cada 6 h aunque ya exista
const PAGES_EVERY_MS = 12 * 60 * 60_000 // las pantallas se vuelven a guardar cada 12 h

export type Readiness = {
    running: boolean
    /** Archivos de la app guardados (service worker). */
    app: boolean
    /** Pantallas guardadas. */
    pages: boolean
    /** Menú, extras, turno y clientes guardados. */
    data: boolean
    /** Última vez que quedó todo listo. */
    at: number
    /** Último intento (aunque haya fallado). */
    tried: number
    dataAt: number
    pagesAt: number
    error: string | null
}

const empty: Readiness = { running: false, app: false, pages: false, data: false, at: 0, tried: 0, dataAt: 0, pagesAt: 0, error: null }
let state: Readiness = empty
let loaded = false
const listeners = new Set<() => void>()

function load() {
    if (loaded) return
    loaded = true
    try {
        const raw = localStorage.getItem(KEY)
        if (raw) state = { ...empty, ...(JSON.parse(raw) as Partial<Readiness>), running: false }
    } catch { /* sin almacenamiento */ }
}

function set(patch: Partial<Readiness>) {
    state = { ...state, ...patch }
    try { localStorage.setItem(KEY, JSON.stringify({ ...state, running: false })) } catch { /* ignorar */ }
    listeners.forEach((l) => { try { l() } catch { /* ignorar */ } })
}

export function getReadiness(): Readiness {
    load()
    return state
}

export function subscribeReadiness(l: () => void): () => void {
    listeners.add(l)
    return () => { listeners.delete(l) }
}

export function isReady(r: Readiness): boolean {
    return r.app && r.pages && r.data
}

/** Borra el estado (al cerrar sesión: las copias también se borran). */
export function resetReadiness(): void {
    loaded = true
    state = empty
    try { localStorage.removeItem(KEY) } catch { /* ignorar */ }
    listeners.forEach((l) => { try { l() } catch { /* ignorar */ } })
}

/** Manda un mensaje al service worker y espera su respuesta (o `null` si se agota el tiempo). */
function askWorker<T extends { type: string }>(msg: Record<string, unknown>, doneType: string, ms: number): Promise<T | null> {
    return new Promise((resolve) => {
        if (!('serviceWorker' in navigator)) { resolve(null); return }
        let finished = false
        const onMsg = (e: MessageEvent) => {
            const d = e.data as T | undefined
            if (d && d.type === doneType) end(d)
        }
        const timer = setTimeout(() => end(null), ms)
        function end(v: T | null) {
            if (finished) return
            finished = true
            clearTimeout(timer)
            navigator.serviceWorker.removeEventListener('message', onMsg)
            resolve(v)
        }
        navigator.serviceWorker.addEventListener('message', onMsg)
        navigator.serviceWorker.ready.then((reg) => {
            if (!reg.active) { end(null); return }
            reg.active.postMessage(msg)
        }).catch(() => end(null))
    })
}

/** Archivos que la pantalla actual ya descargó (el service worker los guarda). */
export function loadedAssets(): string[] {
    try {
        const out: string[] = []
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
        for (const e of entries) {
            const u = new URL(e.name, location.href)
            if (u.origin === location.origin && u.pathname.indexOf('/_next/static/') === 0) out.push(u.pathname + u.search)
        }
        const els = document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[rel="stylesheet"][href]')
        for (let i = 0; i < els.length; i++) {
            const raw = (els[i] as HTMLScriptElement).src || (els[i] as HTMLLinkElement).href
            const u = new URL(raw, location.href)
            if (u.origin === location.origin && u.pathname.indexOf('/_next/static/') === 0) out.push(u.pathname + u.search)
        }
        return out
    } catch {
        return []
    }
}

let running: Promise<Readiness> | null = null

type Ctx = { businessId: string; branchId: string | null; userId: string }

/**
 * Deja el dispositivo listo para trabajar sin internet. `force`: ignora los tiempos de espera (botón del menú).
 * Si no hay internet o el service worker no existe, no hace nada.
 */
export function prepareOffline(supabase: SupabaseClient, ctx: Ctx, force = false): Promise<Readiness> {
    load()
    if (running) return running
    if (!isOnline() || typeof navigator === 'undefined') return Promise.resolve(state)
    if (!force && state.app && state.pages && Date.now() - state.tried < RERUN_MS) {
        // Revisión rápida: ¿sigue habiendo datos del POS en este dispositivo?
        return hasPosBase(ctx.businessId, ctx.branchId, ctx.userId).then((has) => {
            if (has && Date.now() - state.dataAt < DATA_EVERY_MS) return state
            return runPrepare(supabase, ctx, false)
        })
    }
    return runPrepare(supabase, ctx, force)
}

function runPrepare(supabase: SupabaseClient, ctx: Ctx, force: boolean): Promise<Readiness> {
    if (running) return running
    running = (async () => {
        set({ running: true, error: null, tried: Date.now() })
        try {
            const hasSw = 'serviceWorker' in navigator && process.env.NODE_ENV === 'production'
            let appOk = state.app
            let pagesOk = state.pages
            if (hasSw) {
                // 1) todos los archivos de la app, 2) las pantallas (HTML)
                const a = await askWorker<{ type: string; ok: boolean }>({ type: 'precache-all' }, 'precache-done', 120_000)
                if (a) appOk = a.ok
                if (force || !state.pages || Date.now() - state.pagesAt >= PAGES_EVERY_MS) {
                    const p = await askWorker<{ type: string }>(
                        { type: 'cache-pages', pages: MODULE_PAGES, assets: loadedAssets() }, 'pages-done', 120_000)
                    pagesOk = !!p
                    if (p) set({ pagesAt: Date.now() })
                }
            }
            // 3) menú, extras, turno y clientes del POS
            let dataOk = state.data
            const has = await hasPosBase(ctx.businessId, ctx.branchId, ctx.userId)
            if (force || !has || Date.now() - state.dataAt >= DATA_EVERY_MS) {
                dataOk = await warmPosData(supabase, { bizId: ctx.businessId, branchId: ctx.branchId, uid: ctx.userId })
            } else dataOk = true
            const all = appOk && pagesOk && dataOk
            set({
                running: false, app: appOk, pages: pagesOk, data: dataOk,
                dataAt: dataOk ? Date.now() : state.dataAt,
                at: all ? Date.now() : state.at,
                error: all ? null : 'No se pudo descargar todo. Revisa tu internet e inténtalo de nuevo.',
            })
        } catch {
            set({ running: false, error: 'No se pudo descargar todo. Revisa tu internet e inténtalo de nuevo.' })
        } finally {
            running = null
        }
        return state
    })()
    return running
}
