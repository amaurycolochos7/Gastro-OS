'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { startSync } from '@/lib/offline/outbox'
import { kvClear, requestPersistentStorage } from '@/lib/offline/store'

/** Pantallas que se guardan en el dispositivo para abrirlas sin internet (cada 12 h como máximo). */
const MODULE_PAGES = [
    '/dashboard/pos', '/dashboard', '/dashboard/orders', '/dashboard/kitchen', '/dashboard/cash',
    '/dashboard/menu', '/dashboard/menu/recipes', '/dashboard/inventory', '/dashboard/reports', '/dashboard/audit',
    '/dashboard/settings/business', '/dashboard/settings/team', '/dashboard/settings/printing',
    '/dashboard/settings/whatsapp', '/dashboard/settings/plan',
]
const PAGES_KEY = 'gos_pages_saved_at'
const PAGES_EVERY_MS = 12 * 60 * 60 * 1000

function pagesDue(): boolean {
    try {
        const t = Number(localStorage.getItem(PAGES_KEY) || 0)
        return !t || Date.now() - t > PAGES_EVERY_MS
    } catch { return true }
}

/** Archivos de la app ya descargados en esta pantalla (para que el service worker los guarde). */
function loadedAssets(): string[] {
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

function postToWorker(msg: unknown) {
    if (!('serviceWorker' in navigator)) return
    navigator.serviceWorker.ready.then((reg) => { if (reg.active) reg.active.postMessage(msg) }).catch(() => undefined)
}

/**
 * Trabajo sin internet (invisible):
 * - Registra el service worker (la app abre sin conexión) y le pide guardar el Punto de venta.
 * - Arranca el envío automático de los cambios hechos sin internet.
 */
export function OfflineSupport() {
    const pathname = usePathname()

    useEffect(() => {
        startSync(createClient())
        requestPersistentStorage()
        if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
        navigator.serviceWorker.register('/sw.js', { scope: '/' })
            .then(() => {
                // El POS siempre; el resto de pantallas, una vez cada 12 h (cada una se vuelve a guardar al visitarla).
                const due = pagesDue()
                if (due) { try { localStorage.setItem(PAGES_KEY, String(Date.now())) } catch { /* ignorar */ } }
                postToWorker({ type: 'cache-pages', pages: due ? MODULE_PAGES : ['/dashboard/pos'], assets: loadedAssets() })
            })
            .catch(() => undefined)
    }, [])

    // Cada pantalla visitada con internet deja guardados sus archivos.
    useEffect(() => {
        if (process.env.NODE_ENV !== 'production') return
        const t = setTimeout(() => postToWorker({ type: 'cache-pages', pages: [], assets: loadedAssets() }), 2500)
        return () => clearTimeout(t)
    }, [pathname])

    return null
}

/** Al cerrar sesión: borra las copias de pantallas y datos (no los cambios aún sin subir). */
export async function clearOfflineCopies(): Promise<void> {
    try { await kvClear() } catch { /* ignorar */ }
    try { localStorage.removeItem(PAGES_KEY) } catch { /* ignorar */ }
    try {
        if (typeof caches !== 'undefined') {
            const keys = await caches.keys()
            await Promise.all(keys.filter((k) => k.indexOf('gos-pages') === 0 || k.indexOf('gos-api') === 0).map((k) => caches.delete(k)))
        }
    } catch { /* ignorar */ }
}
