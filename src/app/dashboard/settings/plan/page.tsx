'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { Card, KeyValue } from '@/components/ui/Data'
import { Badge, BadgeTone, EmptyState, InlineAlert, LoadingState, ProgressBar } from '@/components/ui/Feedback'

interface PlanInfo {
    plan_name: string
    plan_code: string
    status: string
    price: number
    currency: string
    billing_interval: string
    trial_end: string | null
    current_period_end: string | null
}

interface LimitsInfo {
    products: { used: number; max: number }
    orders_day: { used: number; max: number }
    users: { used: number; max: number }
}

const STATUS: Record<string, { label: string; tone: BadgeTone }> = {
    trialing: { label: 'Periodo de prueba', tone: 'info' },
    active: { label: 'Activo', tone: 'success' },
    past_due: { label: 'Pago pendiente', tone: 'warning' },
    expired: { label: 'Expirado', tone: 'danger' },
    canceled: { label: 'Cancelado', tone: 'danger' },
}

const INTERVAL: Record<string, string> = { trial: 'prueba gratuita', monthly: 'mes', annual: 'año' }

function UsageRow({ label, used, max }: { label: string; used: number; max: number }) {
    return (
        <div className="plan-usage">
            <div className="plan-usage__head">
                <span>{label}</span>
                <span className="tabular"><strong>{used}</strong> de {max}</span>
            </div>
            <ProgressBar value={used} max={max} label={`${label}: ${used} de ${max}`} usage />
        </div>
    )
}

export default function PlanPage() {
    // El negocio sale del contexto (antes se buscaba con .single() sobre las
    // membresías del usuario, que fallaba si la persona tenía más de una).
    const { businessId, businessName, loading: businessLoading } = useBusiness()
    const [plan, setPlan] = useState<PlanInfo | null>(null)
    const [limits, setLimits] = useState<LimitsInfo | null>(null)
    const [loading, setLoading] = useState(true)

    const supabase = createClient()

    const loadPlanData = useCallback(async () => {
        if (!businessId) return
        setLoading(true)

        const todayStart = new Date()
        todayStart.setHours(0, 0, 0, 0)

        // Mismas consultas que antes, en paralelo
        const [{ data: business }, productsResult, usersResult, { count: ordersToday }, { data: sub }] = await Promise.all([
            supabase
                .from('businesses')
                .select('name, limits_products, limits_orders_day, limits_users')
                .eq('id', businessId)
                .single(),
            supabase
                .from('products')
                .select('id', { count: 'exact', head: true })
                .eq('business_id', businessId)
                .is('deleted_at', null),
            supabase
                .from('business_memberships')
                .select('id', { count: 'exact', head: true })
                .eq('business_id', businessId)
                .is('deleted_at', null),
            supabase
                .from('payments')
                .select('id', { count: 'exact', head: true })
                .eq('business_id', businessId)
                .eq('status', 'paid')
                .gte('paid_at', todayStart.toISOString())
                .is('deleted_at', null),
            supabase
                .from('subscriptions')
                .select(`
                    status,
                    trial_end,
                    current_period_end,
                    plan_code_snapshot,
                    price_snapshot,
                    currency,
                    billing_interval,
                    plan_id,
                    plans ( name )
                `)
                .eq('business_id', businessId)
                .single(),
        ])

        if (business) {
            setLimits({
                products: { used: productsResult.count || 0, max: business.limits_products || 100 },
                orders_day: { used: ordersToday || 0, max: business.limits_orders_day || 200 },
                users: { used: usersResult.count || 0, max: business.limits_users || 3 },
            })
        }

        if (sub) {
            const planData = sub.plans as unknown as { name: string } | null
            setPlan({
                plan_name: planData?.name || sub.plan_code_snapshot || 'Sin plan',
                plan_code: sub.plan_code_snapshot || '',
                status: sub.status,
                price: sub.price_snapshot || 0,
                currency: sub.currency || 'MXN',
                billing_interval: sub.billing_interval || '',
                trial_end: sub.trial_end,
                current_period_end: sub.current_period_end,
            })
        }

        setLoading(false)
    }, [businessId, supabase])

    useEffect(() => {
        if (businessLoading) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
        loadPlanData()
    }, [businessLoading, loadPlanData])

    const formatDate = (dateStr: string | null) => {
        if (!dateStr) return '—'
        return new Date(dateStr).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })
    }

    const getDaysRemaining = (dateStr: string | null) => {
        if (!dateStr) return null
        const diffMs = new Date(dateStr).getTime() - new Date().getTime()
        return Math.ceil(diffMs / (1000 * 60 * 60 * 24))
    }

    if (businessLoading || loading) {
        return <Page width="narrow"><PageHeader title="Mi plan" /><LoadingState label="Cargando información del plan…" /></Page>
    }

    const statusInfo = plan ? (STATUS[plan.status] || { label: plan.status, tone: 'neutral' as BadgeTone }) : null
    const daysLeft = plan ? getDaysRemaining(plan.status === 'trialing' ? plan.trial_end : plan.current_period_end) : null

    const dateItems = plan ? [
        ...(plan.status === 'trialing' && plan.trial_end ? [{ label: 'La prueba termina', value: formatDate(plan.trial_end) }] : []),
        ...(plan.current_period_end && plan.status !== 'trialing' ? [{ label: 'Próxima renovación', value: formatDate(plan.current_period_end) }] : []),
        ...(daysLeft !== null ? [{
            label: 'Días restantes',
            value: <span style={{ color: daysLeft <= 2 ? 'var(--danger)' : undefined, fontWeight: 600 }}>{daysLeft <= 0 ? 'Expirado' : `${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}`}</span>,
        }] : []),
    ] : []

    return (
        <Page width="narrow">
            <PageHeader title="Mi plan" subtitle={businessName || undefined} />

            {plan ? (
                <Card padLg>
                    <div className="plan-hero">
                        <div>
                            <p className="plan-hero__name">{plan.plan_name}</p>
                            {plan.plan_code && <p className="plan-hero__code">{plan.plan_code}</p>}
                        </div>
                        {statusInfo && <Badge tone={statusInfo.tone} dot>{statusInfo.label}</Badge>}
                    </div>
                    <p className="plan-hero__price tabular">
                        ${plan.price.toFixed(2)} <span>{plan.currency}{INTERVAL[plan.billing_interval] ? ` / ${INTERVAL[plan.billing_interval]}` : ''}</span>
                    </p>
                    {dateItems.length > 0 && <KeyValue items={dateItems} />}

                    {plan.status === 'trialing' && daysLeft !== null && daysLeft <= 2 && daysLeft > 0 && (
                        <div style={{ marginTop: 'var(--space-4)' }}>
                            <InlineAlert tone="warning">Tu prueba gratuita está por terminar. Contacta al administrador para activar un plan.</InlineAlert>
                        </div>
                    )}
                    {plan.status === 'expired' && (
                        <div style={{ marginTop: 'var(--space-4)' }}>
                            <InlineAlert tone="danger">Tu plan expiró. Contacta al administrador para renovarlo.</InlineAlert>
                        </div>
                    )}
                </Card>
            ) : (
                <EmptyState icon="sparkles" title="Sin información de suscripción" description="No encontramos una suscripción para este negocio. Contacta a soporte." />
            )}

            {limits && (
                <Section title="Uso del plan" id="uso">
                    <Card>
                        <UsageRow label="Productos" used={limits.products.used} max={limits.products.max} />
                        <UsageRow label="Ventas de hoy" used={limits.orders_day.used} max={limits.orders_day.max} />
                        <UsageRow label="Usuarios" used={limits.users.used} max={limits.users.max} />
                    </Card>
                </Section>
            )}
        </Page>
    )
}
