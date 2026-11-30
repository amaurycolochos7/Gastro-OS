'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { authErrorMessage } from '@/lib/auth-errors'
import AuthHeroLayout from '../components/AuthHeroLayout'
import GoogleSignInButton from '../components/GoogleSignInButton'
import { FormField, Input } from '@/components/ui/Field'
import { Button } from '@/components/ui/Button'
import { InlineAlert } from '@/components/ui/Feedback'
import { PasswordToggle } from '../components/PasswordToggle'

export default function LoginPage() {
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [showPassword, setShowPassword] = useState(false)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const router = useRouter()
    const supabase = createClient()

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError('')
        setLoading(true)

        const { error } = await supabase.auth.signInWithPassword({
            email,
            password,
        })

        if (error) {
            setError(authErrorMessage(error.message))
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
            <div className="auth__card">
                <GoogleSignInButton />

                <div className="auth__divider">o con tu correo</div>

                <form onSubmit={handleSubmit} className="auth__form" noValidate={false}>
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

                    <FormField
                        label="Contraseña"
                        htmlFor="login-password"
                        trailing={<Link href="/forgot-password" className="auth__link" style={{ fontSize: 'var(--text-sm)' }}>¿La olvidaste?</Link>}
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
        </AuthHeroLayout>
    )
}
