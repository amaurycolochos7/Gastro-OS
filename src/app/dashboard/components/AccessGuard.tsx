'use client'

// Sesiones ya abiertas: si desactivan al usuario, sale en cuanto vuelve a la app, cambia de pantalla,
// recupera internet o pasan 2 minutos.
import { useCallback, useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { DISABLED_PATH, isAccessDisabled } from '@/lib/auth/disabled'
import { clearOfflineCopies } from './OfflineSupport'

const EVERY_MS = 120_000
const MIN_GAP_MS = 15_000

export function AccessGuard() {
    const pathname = usePathname()
    const last = useRef(0)

    const check = useCallback(async () => {
        if (!navigator.onLine || Date.now() - last.current < MIN_GAP_MS) return
        last.current = Date.now()
        if (await isAccessDisabled(createClient())) {
            await clearOfflineCopies()
            window.location.replace(DISABLED_PATH)
        }
    }, [])

    useEffect(() => { void check() }, [pathname, check])

    useEffect(() => {
        const run = () => { if (document.visibilityState === 'visible') void check() }
        const timer = setInterval(run, EVERY_MS)
        document.addEventListener('visibilitychange', run)
        window.addEventListener('online', run)
        return () => {
            clearInterval(timer)
            document.removeEventListener('visibilitychange', run)
            window.removeEventListener('online', run)
        }
    }, [check])

    return null
}
