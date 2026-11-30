'use client'

import { useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'

interface SubscriptionGuardProps {
    businessId: string
}

const CHECK_EVERY_MS = 60_000
const MIN_GAP_MS = 15_000

/**
 * Componente cliente que monitorea cambios en la suscripción.
 * - suspended → /account/suspended
 * - expired/canceled/past_due → /billing/upgrade
 * - business eliminado → /account/blocked
 * Invisible — no renderiza nada en la UI.
 *
 * Antes consultaba cada 5 s (24 peticiones/min por dispositivo) y hacía lenta
 * la app en tablets viejas. El layout del servidor ya valida en cada carga;
 * aquí basta cada 60 s, sólo con la pestaña visible, y al volver a ella.
 */
export function SubscriptionGuard({ businessId }: SubscriptionGuardProps) {
    const isRedirecting = useRef(false)
    const lastCheck = useRef(0)

    useEffect(() => {
        const supabase = createClient()
        lastCheck.current = Date.now()

        const check = async () => {
            if (isRedirecting.current) return
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
            lastCheck.current = Date.now()

            try {
                // Negocio eliminado + suscripción, en paralelo
                const [{ data: biz }, { data: status }] = await Promise.all([
                    supabase.from('businesses').select('deleted_at').eq('id', businessId).maybeSingle(),
                    supabase.rpc('get_subscription_status', { p_business_id: businessId }),
                ])

                if (biz?.deleted_at) {
                    isRedirecting.current = true
                    window.location.href = '/account/blocked'
                    return
                }

                if (status && !status.is_active) {
                    isRedirecting.current = true
                    window.location.href = status.status === 'suspended' ? '/account/suspended' : '/billing/upgrade'
                }
            } catch {
                // Si hay error de red, no redirigir — esperar al siguiente ciclo
            }
        }

        const interval = setInterval(check, CHECK_EVERY_MS)
        const onVisible = () => {
            if (document.visibilityState === 'visible' && Date.now() - lastCheck.current > MIN_GAP_MS) check()
        }
        document.addEventListener('visibilitychange', onVisible)

        return () => {
            clearInterval(interval)
            document.removeEventListener('visibilitychange', onVisible)
        }
    }, [businessId])

    return null // Invisible
}
