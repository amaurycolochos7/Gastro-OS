'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { signOutHere } from '@/lib/auth/session-backup'
import { AccountStatus } from '@/components/layout/AccountStatus'
import { Button, buttonClass } from '@/components/ui/Button'
import { Badge, LoadingState } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { supportWhatsappUrl } from '@/lib/support'

interface Plan {
    id: string
    slug: string
    name: string
    price: number
    currency: string
    billing_interval: string
    features: {
        limits_products?: number
        limits_orders_day?: number
        limits_users?: number
        limits_storage_mb?: number
    }
}

interface StatusContent {
    title: string
    subtitle: string
    tone: 'accent' | 'danger' | 'warning'
    showDataSafe: boolean
}

export default function BillingUpgradePage() {
    const [plans, setPlans] = useState<Plan[]>([])
    const [subStatus, setSubStatus] = useState<string>('expired')
    const [trialEnd, setTrialEnd] = useState<string | null>(null)
    const [loading, setLoading] = useState(true)
    const [userEmail, setUserEmail] = useState('')
    const [businessName, setBusinessName] = useState('')

    const supabase = createClient()
    const businessIdRef = useRef<string | null>(null)

    useEffect(() => { loadData() }, [])

    // Polling: auto-redirect to dashboard when subscription becomes active
    useEffect(() => {
        if (loading) return

        const interval = setInterval(async () => {
            if (!businessIdRef.current) return

            const { data: status } = await supabase.rpc('get_subscription_status', {
                p_business_id: businessIdRef.current,
            })

            if (status?.is_active) {
                clearInterval(interval)
                window.location.href = '/dashboard'
            }
        }, 5000)

        return () => clearInterval(interval)
    }, [loading])

    async function loadData() {
        const { data: plansData } = await supabase
            .from('plans')
            .select('*')
            .eq('active', true)
            .neq('slug', 'demo')
            .order('price', { ascending: true })

        if (plansData) setPlans(plansData)

        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
            setUserEmail(user.email || '')

            const { data: membership } = await supabase
                .from('business_memberships')
                .select('business_id')
                .eq('user_id', user.id)
                .eq('status', 'active')
                .limit(1)
                .maybeSingle()

            if (membership) {
                businessIdRef.current = membership.business_id
                const { data: bizData } = await supabase
                    .from('businesses')
                    .select('name')
                    .eq('id', membership.business_id)
                    .single()
                if (bizData) setBusinessName(bizData.name)

                const { data: status } = await supabase.rpc('get_subscription_status', {
                    p_business_id: membership.business_id,
                })
                if (status) {
                    setSubStatus(status.status)
                    setTrialEnd(status.trial_end)
                }
            }
        }

        setLoading(false)
    }

    const handleLogout = async () => {
        await signOutHere(supabase)
        window.location.href = '/login'
    }

    const formatPrice = (price: number) => {
        return new Intl.NumberFormat('es-MX', {
            style: 'currency',
            currency: 'MXN',
            minimumFractionDigits: 0,
        }).format(price)
    }

    const getIntervalLabel = (interval: string) => {
        switch (interval) {
            case 'monthly': return '/mes'
            case 'annual': return '/año'
            default: return ''
        }
    }

    const getStatusContent = (): StatusContent => {
        switch (subStatus) {
            case 'expired':
                return {
                    title: 'Tu prueba gratuita terminó',
                    subtitle: trialEnd
                        ? `Finalizó el ${new Date(trialEnd).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}. Para seguir usando GastroOS, elige un plan.`
                        : 'Para seguir usando GastroOS, elige un plan.',
                    tone: 'accent',
                    showDataSafe: true,
                }
            case 'canceled':
                return {
                    title: 'Tu suscripción fue cancelada',
                    subtitle: 'Tu plan fue dado de baja. Elige un nuevo plan para reactivar tu acceso.',
                    tone: 'danger',
                    showDataSafe: true,
                }
            case 'past_due':
                return {
                    title: 'Pago pendiente',
                    subtitle: 'Tu plan tiene un pago pendiente. Contáctanos para resolverlo.',
                    tone: 'warning',
                    showDataSafe: false,
                }
            case 'suspended':
                return {
                    title: 'Cuenta suspendida',
                    subtitle: 'Tu cuenta fue suspendida por un administrador. Contacta soporte.',
                    tone: 'danger',
                    showDataSafe: false,
                }
            default:
                return {
                    title: 'Necesitas un plan activo',
                    subtitle: 'Elige un plan para comenzar a usar GastroOS.',
                    tone: 'accent',
                    showDataSafe: false,
                }
        }
    }

    const buildWhatsappUrl = (planName?: string) => {
        const lines = [
            `Hola, quiero activar ${planName ? `el plan *${planName}*` : 'un plan'} en GastroOS.`,
            businessName ? `Negocio: ${businessName}` : '',
            userEmail ? `Correo: ${userEmail}` : '',
        ].filter(Boolean).join('\n')
        return supportWhatsappUrl(lines)
    }

    if (loading) {
        return (
            <main className="account-status">
                <div className="account-status__inner"><LoadingState label="Cargando planes…" /></div>
            </main>
        )
    }

    const content = getStatusContent()

    return (
        <AccountStatus
            icon={subStatus === 'canceled' || subStatus === 'suspended' ? 'lock' : 'clock'}
            tone={content.tone}
            title={content.title}
            business={businessName || undefined}
            actions={
                <>
                    <a href={buildWhatsappUrl()} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: 'secondary', block: true })}>
                        <Icon name="message" size={18} /> ¿Necesitas ayuda? Escríbenos
                    </a>
                    <Button variant="plain" block onClick={handleLogout} leadingIcon="logout">Cerrar sesión</Button>
                </>
            }
            note={content.showDataSafe ? <><Icon name="lock" size={16} /> Tus datos están guardados. Al activar un plan, vuelves exactamente donde te quedaste.</> : undefined}
            wide={plans.length > 0 ? (
                <div className="plan-options">
                    {plans.map((plan) => {
                        const isPremium = plan.slug.startsWith('premium')
                        const isAnnual = plan.billing_interval === 'annual'
                        return (
                            <div key={plan.id} className={`plan-option${isPremium ? ' is-featured' : ''}`}>
                                {isPremium && (
                                    <span className="plan-option__badge"><Badge tone="accent">{isAnnual ? 'Mayor ahorro' : 'Más popular'}</Badge></span>
                                )}
                                <p className="plan-option__name">{plan.name}</p>
                                <p className="plan-option__price tabular">
                                    {formatPrice(plan.price)} <span>{getIntervalLabel(plan.billing_interval)}</span>
                                </p>
                                <ul className="plan-option__features">
                                    <li><Icon name="check" size={16} /> {plan.features.limits_products || '∞'} productos</li>
                                    <li><Icon name="check" size={16} /> {plan.features.limits_orders_day || '∞'} órdenes por día</li>
                                    <li><Icon name="check" size={16} /> {plan.features.limits_users || '∞'} usuarios</li>
                                </ul>
                                <a
                                    href={buildWhatsappUrl(plan.name)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={buttonClass({ variant: isPremium ? 'primary' : 'secondary', block: true })}
                                >
                                    {isPremium ? 'Contratar plan' : 'Activar plan'}
                                </a>
                            </div>
                        )
                    })}
                </div>
            ) : undefined}
        >
            {content.subtitle}
        </AccountStatus>
    )
}
