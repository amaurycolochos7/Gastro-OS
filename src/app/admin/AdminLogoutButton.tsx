'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { signOutHere } from '@/lib/auth/session-backup'
import { useRouter } from 'next/navigation'
import { AlertDialog } from '@/components/ui/Overlay'
import { Icon } from '@/components/ui/Icon'

export function AdminLogoutButton() {
    const supabase = createClient()
    const router = useRouter()
    const [asking, setAsking] = useState(false)
    const [leaving, setLeaving] = useState(false)

    const handleLogout = async () => {
        setLeaving(true)
        await signOutHere(supabase)
        router.push('/login')
    }

    return (
        <>
            <button type="button" onClick={() => setAsking(true)} className="admin-header__logout" aria-label="Cerrar sesión">
                <Icon name="logout" size={16} />
                <span className="admin-header__label">Salir</span>
            </button>
            <AlertDialog
                open={asking}
                title="¿Cerrar sesión?"
                message="Saldrás del panel de administración."
                tone="danger"
                confirmText="Cerrar sesión"
                confirmVariant="danger"
                loading={leaving}
                onConfirm={handleLogout}
                onCancel={() => setAsking(false)}
            />
        </>
    )
}
