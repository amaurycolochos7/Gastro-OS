'use client'

import { useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import AuthHeroLayout from '../components/AuthHeroLayout'
import { FormField, Input } from '@/components/ui/Field'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { authErrorMessage } from '@/lib/auth-errors'

export default function ForgotPasswordPage() {
    const [email, setEmail] = useState('')
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const [sent, setSent] = useState(false)
    const supabase = createClient()

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError('')
        setLoading(true)

        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
        })

        setLoading(false)

        if (error) {
            setError(authErrorMessage(error.message))
            return
        }

        setSent(true)
    }

    return (
        <AuthHeroLayout
            heroTitle="Recupera el acceso a tu cuenta"
            heroDescription="Te enviamos un enlace seguro para que elijas una contraseña nueva."
            brandSubtitle={sent ? 'Te enviamos un enlace para restablecer tu contraseña.' : 'Escribe tu correo y te enviaremos un enlace para crear una nueva.'}
            title={sent ? 'Revisa tu correo' : '¿Olvidaste tu contraseña?'}
        >
            <div className="auth__card">
                {sent ? (
                    <div className="ui-state ui-state--compact" role="status">
                        <div className="ui-state__icon"><Icon name="mail" size={40} strokeWidth={1.5} /></div>
                        <div className="ui-state__title">Enlace enviado</div>
                        <p className="ui-state__description">
                            Si <strong>{email}</strong> tiene una cuenta, recibirás el enlace en unos minutos. Revisa también la carpeta de spam.
                        </p>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="auth__form">
                        <FormField label="Correo electrónico" htmlFor="fp-email">
                            <Input
                                id="fp-email"
                                type="email"
                                leadingIcon="mail"
                                placeholder="tu@correo.com"
                                autoComplete="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                required
                                autoFocus
                                size="lg"
                            />
                        </FormField>
                        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
                        <Button type="submit" variant="primary" size="lg" block loading={loading}>
                            Enviar enlace
                        </Button>
                    </form>
                )}
            </div>

            <p className="auth__alt">
                <Link href="/login">Volver a iniciar sesión</Link>
            </p>
        </AuthHeroLayout>
    )
}
