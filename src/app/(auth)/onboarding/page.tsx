'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { BusinessType, OperationMode } from '@/lib/types'
import AuthHeroLayout from '../components/AuthHeroLayout'
import { Button } from '@/components/ui/Button'
import { FormField, Input } from '@/components/ui/Field'
import { InlineAlert, Steps } from '@/components/ui/Feedback'
import { Icon, type IconName } from '@/components/ui/Icon'
import { DISABLED_PATH, isAccessDisabled } from '@/lib/auth/disabled'

const BUSINESS_TYPES: { value: BusinessType; label: string }[] = [
    { value: 'taqueria', label: 'Taquería' },
    { value: 'pizzeria', label: 'Pizzería' },
    { value: 'cafeteria', label: 'Cafetería' },
    { value: 'fast_food', label: 'Comida rápida' },
    { value: 'other', label: 'Otro' },
]

const MODES: { value: OperationMode; title: string; desc: string; icon: IconName }[] = [
    { value: 'counter', title: 'Mostrador, food truck o bar', desc: 'Pedidos directos, sin mesas. Configuración rápida.', icon: 'bag' },
    { value: 'restaurant', title: 'Restaurante', desc: 'Con servicio a mesas y cocina.', icon: 'utensils' },
]

export default function OnboardingPage() {
    const [step, setStep] = useState(1)
    const [name, setName] = useState('')
    const [type, setType] = useState<BusinessType>('other')
    const [mode, setMode] = useState<OperationMode | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [checking, setChecking] = useState(true)

    const router = useRouter()
    const supabase = createClient()

    // Verificar si el usuario está bloqueado antes de mostrar onboarding
    useEffect(() => {
        const checkBlocked = async () => {
            const { data: isBlocked } = await supabase.rpc('is_user_blocked')
            if (isBlocked) {
                router.replace('/account/blocked')
                return
            }
            if (await isAccessDisabled(supabase)) {
                router.replace(DISABLED_PATH)
                return
            }
            setChecking(false)
        }
        checkBlocked()
    }, [])

    // Counter: 2 pasos (modo → nombre → crear)
    // Restaurant: 3 pasos (modo → nombre → tipo → crear)
    const totalSteps = mode === 'counter' ? 2 : 3

    const handleSelectMode = (selectedMode: OperationMode) => {
        setMode(selectedMode)
        setStep(2)
    }

    const handleCreateBusiness = async () => {
        const finalName = name.trim() || 'Mi negocio'
        const finalType = mode === 'counter' ? 'other' : type

        setLoading(true)
        setError('')

        const { data, error: rpcError } = await supabase.rpc(
            'create_business_and_owner_membership',
            {
                p_name: finalName,
                p_type: finalType,
                p_operation_mode: mode,
            }
        )

        if (rpcError) {
            console.error('[Onboarding] RPC network error:', rpcError)
            setError('No hay conexión. Revisa tu internet e inténtalo de nuevo.')
            setLoading(false)
            return
        }

        if (!data?.success) {
            console.warn('[Onboarding] RPC rejected:', data)
            const code = data?.code || 'UNKNOWN'
            if (code === 'ALREADY_HAS_BUSINESS') {
                setError('Ya tienes un negocio registrado. Te llevamos a tu panel…')
                setTimeout(() => router.push('/dashboard'), 1500)
            } else if (code === 'ACCOUNT_BLOCKED') {
                router.replace('/account/blocked')
            } else {
                setError(data?.message || 'Error al crear el negocio. Intenta de nuevo.')
            }
            setLoading(false)
            return
        }

        router.push('/dashboard')
    }

    if (checking) return null

    const stepNames = mode === 'counter' ? ['Cómo vendes', 'Nombre'] : ['Cómo vendes', 'Nombre', 'Tipo de comida']

    return (
        <AuthHeroLayout
            heroTitle="Tu negocio listo en un minuto"
            heroDescription="Responde dos o tres preguntas y empieza a vender. Todo se puede cambiar después."
            heroFeatures={['Sin instalar nada', 'Funciona en tablet, celular y computadora', 'Tus datos se guardan en la nube']}
            brandSubtitle={`Paso ${step} de ${totalSteps}`}
            title={step === 1 ? 'Empecemos' : step === 2 ? (mode === 'counter' ? '¿Cómo se llama tu negocio?' : 'Nombre de tu restaurante') : '¿Qué tipo de comida?'}
        >
            <div className="auth__card">
                <Steps steps={stepNames} current={step - 1} />

                {/* Paso 1: ¿Cómo vendes? */}
                {step === 1 && (
                    <div className="choice-grid" role="radiogroup" aria-label="¿Cómo vendes?" style={{ marginTop: 'var(--space-5)' }}>
                        {MODES.map((m) => (
                            <button
                                key={m.value}
                                type="button"
                                role="radio"
                                aria-checked={mode === m.value}
                                className="choice"
                                onClick={() => handleSelectMode(m.value)}
                            >
                                <span className="choice__icon" aria-hidden="true"><Icon name={m.icon} size={24} /></span>
                                <span className="choice__text">
                                    <span className="choice__title">{m.title}</span>
                                    <span className="choice__desc">{m.desc}</span>
                                </span>
                            </button>
                        ))}
                    </div>
                )}

                {/* Paso 2: Nombre */}
                {step === 2 && (
                    <form
                        className="auth__form"
                        style={{ marginTop: 'var(--space-5)' }}
                        onSubmit={(e) => { e.preventDefault(); if (mode === 'counter') handleCreateBusiness(); else setStep(3) }}
                    >
                        <FormField label="Nombre del negocio" htmlFor="ob-name" hint="Puedes cambiarlo después.">
                            <Input
                                id="ob-name"
                                size="lg"
                                placeholder={mode === 'counter' ? 'Mi negocio' : 'Nombre del restaurante'}
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                autoComplete="organization"
                                autoFocus
                            />
                        </FormField>

                        {error && <InlineAlert tone="danger">{error}</InlineAlert>}

                        <Button type="submit" variant="primary" size="lg" block loading={loading && mode === 'counter'}>
                            {mode === 'counter' ? 'Empezar a vender' : 'Continuar'}
                        </Button>
                    </form>
                )}

                {/* Paso 3: Tipo de comida (solo restaurante) */}
                {step === 3 && mode === 'restaurant' && (
                    <div className="auth__form" style={{ marginTop: 'var(--space-5)' }}>
                        <div className="choice-grid choice-grid--2" role="radiogroup" aria-label="Tipo de comida">
                            {BUSINESS_TYPES.map((t) => (
                                <button
                                    key={t.value}
                                    type="button"
                                    role="radio"
                                    aria-checked={type === t.value}
                                    className="choice"
                                    onClick={() => setType(t.value)}
                                >
                                    <span className="choice__text">
                                        <span className="choice__title">{t.label}</span>
                                    </span>
                                    {type === t.value && <Icon name="checkCircle" size={20} />}
                                </button>
                            ))}
                        </div>

                        {error && <InlineAlert tone="danger">{error}</InlineAlert>}

                        <Button variant="primary" size="lg" block onClick={handleCreateBusiness} loading={loading}>
                            Crear restaurante
                        </Button>
                    </div>
                )}

                {step > 1 && !loading && (
                    <Button variant="plain" block leadingIcon="chevronLeft" onClick={() => setStep(step - 1)} style={{ marginTop: 'var(--space-3)' }}>
                        Atrás
                    </Button>
                )}
            </div>
        </AuthHeroLayout>
    )
}
