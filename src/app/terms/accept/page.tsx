'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { AccountStatus } from '@/components/layout/AccountStatus'
import { Button, buttonClass } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'

const TERMS_VERSION = 'v2026-02-12'

export default function AcceptTermsPage() {
    const router = useRouter()
    const [accepting, setAccepting] = useState(false)
    const [error, setError] = useState('')
    const [isUpdate, setIsUpdate] = useState(false)
    const [loaded, setLoaded] = useState(false)

    // Check if this is a re-acceptance (version changed)
    useEffect(() => {
        const check = async () => {
            const supabase = createClient()
            const { data: { user } } = await supabase.auth.getUser()
            if (!user) return
            const { data: profile } = await supabase
                .from('profiles')
                .select('accepted_terms_version')
                .eq('user_id', user.id)
                .maybeSingle()
            if (profile?.accepted_terms_version && profile.accepted_terms_version !== TERMS_VERSION) {
                setIsUpdate(true)
            }
            setLoaded(true)
        }
        check()
    }, [])

    const handleAccept = async () => {
        setAccepting(true)
        setError('')

        const supabase = createClient()

        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
            router.push('/login')
            return
        }

        const { error: upsertError } = await supabase
            .from('profiles')
            .upsert({
                user_id: user.id,
                accepted_terms_at: new Date().toISOString(),
                accepted_terms_version: TERMS_VERSION,
            })

        if (upsertError) {
            console.error('[AcceptTerms] Error:', upsertError)
            setError('No se pudo guardar tu aceptación. Inténtalo de nuevo.')
            setAccepting(false)
            return
        }

        router.push('/dashboard')
    }

    return (
        <AccountStatus
            icon="note"
            tone="accent"
            title={isUpdate ? 'Actualizamos los términos' : 'Términos y condiciones'}
            actions={
                <>
                    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
                    <Button variant="primary" size="lg" block onClick={handleAccept} loading={accepting}>
                        Acepto los términos y condiciones
                    </Button>
                    <Link href="/terms" target="_blank" className={buttonClass({ variant: 'plain', block: true })}>
                        Leer los términos completos <Icon name="external" size={16} />
                    </Link>
                </>
            }
            note={`Versión ${TERMS_VERSION}`}
        >
            {isUpdate
                ? 'Revisa los cambios y confirma para seguir usando GastroOS.'
                : 'Para continuar usando GastroOS, necesitas aceptar nuestros términos y condiciones.'}
        </AccountStatus>
    )
}
