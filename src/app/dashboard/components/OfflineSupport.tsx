'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { startSync } from '@/lib/offline/outbox'
import { kvClear, requestPersistentStorage } from '@/lib/offline/store'
import { useBusiness } from '@/lib/context/BusinessContext'
import { loadedAssets, prepareOffline, resetReadiness } from '@/lib/offline/readiness'

const PAGES_KEY = 'gos_pages_saved_at'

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
    const { businessId, branchId, userId } = useBusiness()

    useEffect(() => {
        startSync(createClient())
        requestPersistentStorage()
        if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return
        let cancelled = false
        navigator.serviceWorker.register('/sw.js', { scope: '/' })
            .then(() => {
                if (cancelled || !businessId || !userId) return
                // Deja el dispositivo listo sin internet: todos los archivos de la app, las pantallas y el menú del POS.
                void prepareOffline(createClient(), { businessId, branchId, userId })
            })
            .catch(() => undefined)
        return () => { cancelled = true }
    }, [businessId, branchId, userId])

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
    resetReadiness()
    try {
        if (typeof caches !== 'undefined') {
            const keys = await caches.keys()
            await Promise.all(keys.filter((k) => k.indexOf('gos-pages') === 0 || k.indexOf('gos-api') === 0).map((k) => caches.delete(k)))
        }
    } catch { /* ignorar */ }
}
