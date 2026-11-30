'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { validatePasswordChecks } from '@/lib/password'
import AuthHeroLayout from '../components/AuthHeroLayout'
import GoogleSignInButton from '../components/GoogleSignInButton'
import { PasswordToggle } from '../components/PasswordToggle'
import { FormField, Input, Checkbox } from '@/components/ui/Field'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { authErrorMessage } from '@/lib/auth-errors'

const TERMS_VERSION = 'v2026-02-12'

export default function RegisterPage() {
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [confirmPassword, setConfirmPassword] = useState('')
    const [showPassword, setShowPassword] = useState(false)
    const [showConfirmPassword, setShowConfirmPassword] = useState(false)
    const [acceptedTerms, setAcceptedTerms] = useState(false)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const router = useRouter()
    const supabase = createClient()

    const passwordChecks = validatePasswordChecks(password)
    const allChecksPassed = passwordChecks.every(c => c.test)

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError('')

        if (!acceptedTerms) {
            setError('Debes aceptar los términos y condiciones')
            return
        }

        if (password !== confirmPassword) {
            setError('Las contraseñas no coinciden')
            return
        }

        if (!allChecksPassed) {
            setError('La contraseña no cumple los requisitos')
            return
        }

        setLoading(true)

        const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: {
                emailRedirectTo: `${window.location.origin}/auth/callback`,
            },
        })

        if (error) {
            setError(authErrorMessage(error.message))
            setLoading(false)
            return
        }

        // Guardar aceptación de términos en profiles
        if (data.user) {
            await supabase.from('profiles').upsert({
                user_id: data.user.id,
                accepted_terms_at: new Date().toISOString(),
                accepted_terms_version: TERMS_VERSION,
            })
        }

        router.push('/register/verify')
    }

    return (
        <AuthHeroLayout
            heroTitle="Tu punto de venta, listo en minutos"
            heroDescription="Configura tu negocio y empieza a cobrar hoy mismo."
            heroFeatures={['Alta rápida, sin complicaciones', 'Caja, inventario y reportes incluidos', 'Funciona en tablet, celular y computadora']}
            brandSubtitle="Crea tu cuenta gratis"
            title="Crea tu cuenta"
        >
            <div className="auth__card">
                <GoogleSignInButton />

                <div className="auth__divider">o con tu correo</div>

                <form onSubmit={handleSubmit} className="auth__form">
                    <FormField label="Correo electrónico" htmlFor="reg-email">
                        <Input
                            id="reg-email"
                            type="email"
                            leadingIcon="mail"
                            placeholder="tu@correo.com"
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            required
                            size="lg"
                        />
                    </FormField>

                    <FormField label="Contraseña" htmlFor="reg-password">
                        <Input
                            id="reg-password"
                            type={showPassword ? 'text' : 'password'}
                            leadingIcon="lock"
                            placeholder="Crea una contraseña"
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            size="lg"
                            aria-describedby="reg-password-reqs"
                            trailing={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword(!showPassword)} />}
                        />
                        {password.length > 0 && (
                            <ul className="pw-reqs" id="reg-password-reqs" aria-label="Requisitos de la contraseña">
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
                        htmlFor="reg-confirm"
                        error={confirmPassword && password !== confirmPassword ? 'Las contraseñas no coinciden' : undefined}
                    >
                        <Input
                            id="reg-confirm"
                            type={showConfirmPassword ? 'text' : 'password'}
                            leadingIcon="lock"
                            placeholder="Repite la contraseña"
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            required
                            size="lg"
                            invalid={!!confirmPassword && password !== confirmPassword}
                            trailing={<PasswordToggle shown={showConfirmPassword} onToggle={() => setShowConfirmPassword(!showConfirmPassword)} />}
                        />
                    </FormField>

                    <Checkbox
                        checked={acceptedTerms}
                        onChange={setAcceptedTerms}
                        label={<>Acepto los <a href="/terms" target="_blank" rel="noopener noreferrer" className="auth__link">términos y condiciones</a></>}
                    />

                    {error && <InlineAlert tone="danger">{error}</InlineAlert>}

                    <Button type="submit" variant="primary" size="lg" block loading={loading} disabled={!acceptedTerms}>
                        Crear cuenta
                    </Button>
                </form>
            </div>

            <p className="auth__alt">
                ¿Ya tienes cuenta? <Link href="/login">Inicia sesión</Link>
            </p>
        </AuthHeroLayout>
    )
}
