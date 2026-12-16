'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { authErrorMessage } from '@/lib/auth-errors'
import AuthHeroLayout from '../components/AuthHeroLayout'
import GoogleSignInButton from '../components/GoogleSignInButton'
import { FormField, Input, PhoneInput, SegmentedControl } from '@/components/ui/Field'
import { Button } from '@/components/ui/Button'
import { InlineAlert, LoadingState } from '@/components/ui/Feedback'
import { hasSessionBackup, recoverSession, reportSessionEvent, signOutHere } from '@/lib/auth/session-backup'
import { PasswordToggle } from '../components/PasswordToggle'
import { DISABLED_MESSAGE, isAccessDisabled } from '@/lib/auth/disabled'

type Mode = 'email' | 'phone'
const MODE_KEY = 'gastroos-login-mode'

export default function LoginPage() {
    const [mode, setMode] = useState<Mode>('email')
    const [email, setEmail] = useState('')
    const [phone, setPhone] = useState('')
    const [password, setPassword] = useState('')
    const [showPassword, setShowPassword] = useState(false)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const [recovering, setRecovering] = useState(false)
    const router = useRouter()
    const supabase = createClient()

    // Si el dispositivo perdió la sesión (cookies que Safari del iPad no manda) pero la copia de seguridad
    // sigue ahí, se restaura sola y se entra sin pedir la contraseña.
    useEffect(() => {
        if (!hasSessionBackup()) return
        let cancelled = false
        // Solo si hay copia: así el formulario no parpadea.
        setRecovering(true)
        recoverSession(supabase).then((r) => {
            if (cancelled) return
            if (r === 'ok') { reportSessionEvent('recovered'); window.location.replace('/dashboard'); return }
            if (r === 'failed') reportSessionEvent('recover_failed')
            setRecovering(false)
        })
        return () => { cancelled = true }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    // Vuelta de Google con un usuario desactivado.
    useEffect(() => {
        if (window.location.search.indexOf('account_disabled') >= 0) setError(DISABLED_MESSAGE)
    }, [])

    // Recuerda con qué entró la última vez en este dispositivo.
    useEffect(() => {
        try {
            const saved = localStorage.getItem(MODE_KEY)
            // eslint-disable-next-line react-hooks/set-state-in-effect -- preferencia guardada, se lee una sola vez
            if (saved === 'phone' || saved === 'email') setMode(saved)
        } catch { /* sin almacenamiento: se queda en correo */ }
    }, [])

    const chooseMode = (m: Mode) => {
        setMode(m); setError('')
        try { localStorage.setItem(MODE_KEY, m) } catch { /* ignorar */ }
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError('')
        setLoading(true)

        if (mode === 'phone') {
            if (phone.length < 10) { setError('Escribe tu teléfono de 10 dígitos.'); setLoading(false); return }
            try {
                const res = await fetch('/api/auth/phone-login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ phone, password }),
                })
                const data = await res.json().catch(() => ({}))
                if (!res.ok) { setError(data.error || 'No se pudo iniciar sesión. Intenta de nuevo.'); setLoading(false); return }
            } catch {
                setError('Error de conexión. Intenta de nuevo.'); setLoading(false); return
            }
            router.push('/dashboard')
            router.refresh()
            return
        }

        const { error } = await supabase.auth.signInWithPassword({
            email,
            password,
        })

        if (error) {
            setError(authErrorMessage(error.message))
            setLoading(false)
            return
        }

        if (await isAccessDisabled(supabase)) {
            await signOutHere(supabase)
            setError(DISABLED_MESSAGE)
            setLoading(false)
            return
        }

        router.push('/dashboard')
    }

    return (
        <AuthHeroLayout
            heroTitle="Gestiona tu restaurante con claridad"
            heroDescription="Punto de venta, cocina, caja, inventario y reportes en una sola plataforma."
            heroFeatures={['Punto de venta rápido y táctil', 'Pantalla de cocina en tiempo real', 'Caja con arqueo y corte', 'Inventario y reportes']}
            brandSubtitle="Entra a tu punto de venta"
            title="Inicia sesión"
        >
            {recovering ? (
                <div className="auth__card">
                    <LoadingState label="Recuperando tu sesión…" />
                </div>
            ) : (
            <>
            <div className="auth__card">
                <GoogleSignInButton />

                <div className="auth__divider">o entra con</div>

                <form onSubmit={handleSubmit} className="auth__form" noValidate={false}>
                    <SegmentedControl<Mode>
                        label="Cómo quieres entrar"
                        value={mode}
                        onChange={chooseMode}
                        options={[{ value: 'email', label: 'Correo', icon: 'mail' }, { value: 'phone', label: 'Teléfono', icon: 'phone' }]}
                    />

                    {mode === 'email' ? (
                        <FormField label="Correo electrónico" htmlFor="login-email">
                            <Input
                                id="login-email"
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
                    ) : (
                        <FormField label="Teléfono" htmlFor="login-phone" hint="Tu número de 10 dígitos.">
                            <PhoneInput
                                id="login-phone"
                                leadingIcon="phone"
                                placeholder="961 123 4567"
                                autoComplete="tel-national"
                                value={phone}
                                onChange={setPhone}
                                required
                                autoFocus
                                size="lg"
                            />
                        </FormField>
                    )}

                    <FormField
                        label="Contraseña"
                        htmlFor="login-password"
                        trailing={mode === 'email' ? <Link href="/forgot-password" className="auth__link" style={{ fontSize: 'var(--text-sm)' }}>¿La olvidaste?</Link> : undefined}
                        hint={mode === 'phone' ? '¿La olvidaste? Pídele al dueño que te la cambie en Equipo.' : undefined}
                    >
                        <Input
                            id="login-password"
                            type={showPassword ? 'text' : 'password'}
                            leadingIcon="lock"
                            placeholder="Tu contraseña"
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            required
                            size="lg"
                            trailing={<PasswordToggle shown={showPassword} onToggle={() => setShowPassword(!showPassword)} />}
                        />
                    </FormField>

                    {error && <InlineAlert tone="danger">{error}</InlineAlert>}

                    <Button type="submit" variant="primary" size="lg" block loading={loading}>
                        Ingresar
                    </Button>
                </form>
            </div>

            <p className="auth__alt">
                ¿Aún no tienes cuenta? <Link href="/register">Crea una gratis</Link>
            </p>
            </>
            )}
        </AuthHeroLayout>
    )
}
