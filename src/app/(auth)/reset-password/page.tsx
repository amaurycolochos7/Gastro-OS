'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { validatePasswordChecks } from '@/lib/password'
import AuthHeroLayout from '../components/AuthHeroLayout'
import { PasswordToggle } from '../components/PasswordToggle'
import { FormField, Input } from '@/components/ui/Field'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { authErrorMessage } from '@/lib/auth-errors'

export default function ResetPasswordPage() {
    const [password, setPassword] = useState('')
    const [confirmPassword, setConfirmPassword] = useState('')
    const [showPassword, setShowPassword] = useState(false)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const [checkingSession, setCheckingSession] = useState(true)
    const [success, setSuccess] = useState(false)
    const router = useRouter()
    const supabase = createClient()

    useEffect(() => {
        const checkSession = async () => {
            const { data: { user } } = await supabase.auth.getUser()
            if (!user) {
                router.replace('/login')
                return
            }
            setCheckingSession(false)
        }
        checkSession()
    }, [router, supabase])

    const passwordChecks = validatePasswordChecks(password)
    const allChecksPassed = passwordChecks.every(c => c.test)

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError('')

        if (password !== confirmPassword) {
            setError('Las contraseñas no coinciden')
            return
        }

        if (!allChecksPassed) {
            setError('La contraseña no cumple los requisitos')
            return
        }

        setLoading(true)
        const { error } = await supabase.auth.updateUser({ password })
        setLoading(false)

        if (error) {
            setError(authErrorMessage(error.message))
            return
        }

        setSuccess(true)
        setTimeout(() => router.push('/dashboard'), 1500)
    }

    if (checkingSession) {
        return null
    }

    return (
        <AuthHeroLayout
            heroTitle="Casi listo"
            heroDescription="Elige una nueva contraseña para tu cuenta."
            brandSubtitle={success ? 'Te llevamos a tu panel…' : 'Usa al menos los requisitos que se indican.'}
            title={success ? 'Contraseña actualizada' : 'Elige tu nueva contraseña'}
        >
            <div className="auth__card">
                {success ? (
                    <div className="ui-state ui-state--success ui-state--compact" role="status">
                        <div className="ui-state__icon"><Icon name="checkCircle" size={40} strokeWidth={1.5} /></div>
                        <div className="ui-state__title">Listo</div>
                        <p className="ui-state__description">Tu contraseña se cambió correctamente.</p>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="auth__form">
                        <FormField label="Nueva contraseña" htmlFor="rp-password">
                            <Input
                                id="rp-password"
                                type={showPassword ? 'text' : 'password'}
                                leadingIcon="lock"
                                autoComplete="new-password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                required
                                autoFocus
                                size="lg"
                                trailing={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword(!showPassword)} />}
                            />
                            {password.length > 0 && (
                                <ul className="pw-reqs" aria-label="Requisitos de la contraseña">
                                    {passwordChecks.map((check) => (
                                        <li key={check.label} className={check.test ? 'is-ok' : undefined}>
                                            <Icon name={check.test ? 'checkCircle' : 'alertCircle'} size={16} />
                                            <span>{check.label}</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </FormField>
                        <FormField
                            label="Confirmar contraseña"
                            htmlFor="rp-confirm"
                            error={confirmPassword && password !== confirmPassword ? 'Las contraseñas no coinciden' : undefined}
                        >
                            <Input
                                id="rp-confirm"
                                type={showPassword ? 'text' : 'password'}
                                leadingIcon="lock"
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                required
                                size="lg"
                                invalid={!!confirmPassword && password !== confirmPassword}
                            />
                        </FormField>
                        {error && <InlineAlert tone="danger">{error}</InlineAlert>}
                        <Button type="submit" variant="primary" size="lg" block loading={loading}>
                            Guardar contraseña
                        </Button>
                    </form>
                )}
            </div>
        </AuthHeroLayout>
    )
}
