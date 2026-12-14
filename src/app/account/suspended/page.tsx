'use client'

import { useEffect, useState, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { signOutHere } from '@/lib/auth/session-backup'
import { AccountStatus } from '@/components/layout/AccountStatus'
import { Button, buttonClass } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { supportWhatsappUrl } from '@/lib/support'

export default function SuspendedPage() {
    const [reason, setReason] = useState<string>('')
    const [userEmail, setUserEmail] = useState<string>('')
    const [businessName, setBusinessName] = useState<string>('')
    const [loading, setLoading] = useState(true)
    const supabase = createClient()
    const businessIdRef = useRef<string | null>(null)

    useEffect(() => {
        loadReason()
    }, [])

    // Auto-polling: verificar cada 10s si la suspensión fue levantada
    useEffect(() => {
        const interval = setInterval(async () => {
            if (!businessIdRef.current) return
            const { data: status } = await supabase.rpc('get_subscription_status', {
                p_business_id: businessIdRef.current,
            })
            if (status && status.status !== 'suspended') {
                clearInterval(interval)
                window.location.href = '/dashboard'
            }
        }, 10000)

        return () => clearInterval(interval)
    }, [])

    async function loadReason() {
        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
            setUserEmail(user.email || '')

            const { data: membership } = await supabase
                .from('business_memberships')
                .select('business_id')
                .eq('user_id', user.id)
                .maybeSingle()

            if (membership) {
                businessIdRef.current = membership.business_id

                // Obtener nombre del negocio
                const { data: business } = await supabase
                    .from('businesses')
                    .select('name')
                    .eq('id', membership.business_id)
                    .maybeSingle()

                if (business?.name) {
                    setBusinessName(business.name)
                }

                const { data: status } = await supabase.rpc('get_subscription_status', {
                    p_business_id: membership.business_id,
                })

                // Si ya no está suspendido, redirigir de inmediato
                if (status && status.status !== 'suspended') {
                    window.location.href = '/dashboard'
                    return
                }

                if (status?.notes) {
                    setReason(status.notes)
                }
            }
        }
        setLoading(false)
    }

    const handleLogout = async () => {
        await signOutHere(supabase)
        window.location.href = '/login'
    }

    // Construir URL de WhatsApp con mensaje pre-llenado
    const buildWhatsappUrl = () => {
        const lines = [
            '*Cuenta Suspendida — Solicitud de Soporte*',
            '',
            `Correo: ${userEmail || 'No disponible'}`,
            `Negocio: ${businessName || 'No disponible'}`,
            `Motivo de suspensión: ${reason || 'No especificado'}`,
            '',
            'Solicito revisión de mi cuenta. Gracias.',
        ].join('\n')
        return supportWhatsappUrl(lines)
    }

    if (loading) return null

    return (
        <AccountStatus
            icon="pause"
            tone="warning"
            title="Cuenta suspendida"
            business={businessName || undefined}
            actions={
                <>
                    <a href={buildWhatsappUrl()} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'primary', size: 'lg', block: true })}>
                        <Icon name="message" size={18} /> Contactar a soporte
                    </a>
                    <Button variant="secondary" size="lg" block onClick={handleLogout}>Cerrar sesión</Button>
                </>
            }
            note={<><Spinner /> Esta pantalla se actualiza sola cuando se reactive tu cuenta.</>}
        >
            Un administrador suspendió temporalmente el acceso a tu cuenta.
            {reason && (
                <div className="account-status__reason">
                    <span>Motivo</span>
                    {reason}
                </div>
            )}
        </AccountStatus>
    )
}
