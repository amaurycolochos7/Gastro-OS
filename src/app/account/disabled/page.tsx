'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { signOutHere } from '@/lib/auth/session-backup'
import { clearOfflineCopies } from '@/app/dashboard/components/OfflineSupport'
import { DISABLED_MESSAGE } from '@/lib/auth/disabled'
import { ErrorState } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'

export default function AccountDisabledPage() {
    // Cierra la sesión de este dispositivo y borra lo guardado para usar sin internet.
    useEffect(() => {
        void clearOfflineCopies().then(() => signOutHere(createClient()))
    }, [])

    return (
        <main className="auth">
            <ErrorState
                title="No tienes acceso"
                description={DISABLED_MESSAGE}
                actions={<Button variant="primary" size="lg" onClick={() => window.location.replace('/login')}>Entrar con otra cuenta</Button>}
            />
        </main>
    )
}
