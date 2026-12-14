'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { signOutHere } from '@/lib/auth/session-backup'
import { useRouter } from 'next/navigation'
import { AccountStatus } from '@/components/layout/AccountStatus'
import { Button, buttonClass } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { supportWhatsappUrl } from '@/lib/support'

export default function BlockedAccountPage() {
    const router = useRouter()
    const [leaving, setLeaving] = useState(false)

    const handleLogout = async () => {
        setLeaving(true)
        const supabase = createClient()
        await signOutHere(supabase)
        router.push('/login')
    }

    return (
        <AccountStatus
            icon="lock"
            tone="danger"
            title="Cuenta eliminada"
            actions={
                <>
                    <a
                        href={supportWhatsappUrl('Hola, mi cuenta fue eliminada y necesito ayuda')}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonClass({ variant: 'primary', size: 'lg', block: true })}
                    >
                        <Icon name="message" size={18} /> Contactar a soporte
                    </a>
                    <Button variant="secondary" size="lg" block onClick={handleLogout} loading={leaving}>Cerrar sesión</Button>
                </>
            }
            note="Si crees que es un error, escríbenos por WhatsApp."
        >
            Un administrador desactivó la cuenta de este negocio. Ya no tienes acceso al sistema.
        </AccountStatus>
    )
}
