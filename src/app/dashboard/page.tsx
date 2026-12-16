'use client'

import { useState, useEffect } from 'react'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { StatCard } from '@/components/ui/Data'
import { ButtonLink } from '@/components/ui/Button'
import { InlineAlert, Skeleton } from '@/components/ui/Feedback'
import { canSee, navItemFor } from '@/lib/navigation'
import { capitalize } from '@/lib/format'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useRouter } from 'next/navigation'
import { homeFor } from '@/lib/navigation'

interface PlanBannerData {
    plan_name: string
    plan_code: string
    status: string
    trial_end: string | null
    current_period_end: string | null
    days_left: number | null
}

export default function DashboardPage() {
    const { businessId, businessName, role, userId, permissionOverrides, kitchenEnabled, branchId, canSwitchBranch, branches, loading: businessLoading } = useBusiness()
    const [stats, setStats] = useState({
        shiftSales: 0,
        shiftOrders: 0,
        todaySales: 0,
        todayOrders: 0,
        pendingOrders: 0,
        cashStatus: 'Cerrada' as 'Abierta' | 'Cerrada',
        cashAmount: 0,
        cashRegisterId: null as string | null,
    })
    const [planData, setPlanData] = useState<PlanBannerData | null>(null)
    const [loading, setLoading] = useState(true)

    const supabase = createClient()
    const router = useRouter()
    // Cajero y cocina entran directo a su pantalla de trabajo.
    const home = role ? homeFor({ role, kitchenEnabled, overrides: permissionOverrides }) : null
    useEffect(() => { if (home) router.replace(home) }, [home, router])

    useEffect(() => {
        if (businessLoading || !businessId || !userId) return
        loadStats()
        if (role === 'OWNER') loadPlanData()
    }, [businessLoading, businessId, userId])

    async function loadPlanData() {
        const { data: sub } = await supabase
            .from('subscriptions')
            .select(`
                status,
                trial_end,
                current_period_end,
                plan_code_snapshot,
                plans ( name )
            `)
            .eq('business_id', businessId)
            .single()

        if (sub) {
            const planInfo = sub.plans as unknown as { name: string } | null
            const endDate = sub.status === 'trialing' ? sub.trial_end : sub.current_period_end
            let daysLeft: number | null = null
            if (endDate) {
                const diffMs = new Date(endDate).getTime() - Date.now()
                daysLeft = Math.ceil(diffMs / (1000 * 60 * 60 * 24))
            }
            setPlanData({
                plan_name: planInfo?.name || sub.plan_code_snapshot || 'Sin plan',
                plan_code: sub.plan_code_snapshot || '',
                status: sub.status,
                trial_end: sub.trial_end,
                current_period_end: sub.current_period_end,
                days_left: daysLeft,
            })
        }
    }

    async function loadStats() {
        setLoading(true)

        const today = new Date()
        today.setHours(0, 0, 0, 0)
        const todayISO = today.toISOString()

        try {
            const [{ data: openRegister }, { data: todayPayments }, { count: pendingCount }] = await Promise.all([
                supabase
                    .from('cash_registers')
                    .select('id, opening_amount, opened_at')
                    .eq('business_id', businessId)
                    .eq('branch_id', branchId ?? '')
                    .eq('opened_by', userId)
                    .eq('status', 'open')
                    .is('deleted_at', null)
                    .maybeSingle(),
                supabase
                    .from('payments')
                    .select('amount, paid_at')
                    .eq('business_id', businessId)
                    .eq('status', 'paid')
                    .is('deleted_at', null)
                    .gte('paid_at', todayISO),
                supabase
                    .from('orders')
                    .select('id', { count: 'exact', head: true })
                    .eq('business_id', businessId)
                    .in('status', ['OPEN', 'IN_PREP', 'READY', 'DELIVERED'])
                    .is('deleted_at', null),
            ])

            let shiftSales = 0
            let shiftOrders = 0

            if (openRegister) {
                const { data: shiftPayments } = await supabase
                    .from('payments')
                    .select('amount')
                    .eq('cash_register_id', openRegister.id)
                    .eq('status', 'paid')
                    .is('deleted_at', null)

                shiftSales = shiftPayments?.reduce((sum, p) => sum + (p.amount || 0), 0) || 0
                shiftOrders = shiftPayments?.length || 0
            }

            const todaySales = todayPayments?.reduce((sum, p) => sum + (p.amount || 0), 0) || 0
            const todayOrders = todayPayments?.length || 0

            setStats({
                shiftSales,
                shiftOrders,
                todaySales,
                todayOrders,
                pendingOrders: pendingCount || 0,
                cashStatus: openRegister ? 'Abierta' : 'Cerrada',
                cashAmount: openRegister?.opening_amount || 0,
                cashRegisterId: openRegister?.id || null,
            })
        } catch (error) {
            console.error('Error loading stats:', error)
        }

        setLoading(false)
    }

    const ticketPromedio = stats.todayOrders > 0 ? stats.todaySales / stats.todayOrders : 0
    const money = (n: number) => `$${n.toFixed(2)}`

    const getPlanStatusLabel = (status: string) => {
        const m: Record<string, string> = {
            trialing: 'Prueba',
            active: 'Activo',
            past_due: 'Pago pendiente',
            expired: 'Expirado',
            canceled: 'Cancelado',
        }
        return m[status] || status
    }

    const navCtx = role ? { role, kitchenEnabled, overrides: permissionOverrides } : null
    const can = (href: string) => {
        const item = navItemFor(href)
        return !!(navCtx && item && canSee(item, navCtx))
    }
    // Las ventas de TODO el negocio son del dueño/administrador; el cajero solo ve su propio turno.
    const seesSales = can('/dashboard/reports')

    const planNeedsAttention = !!planData && (
        planData.status === 'expired' || planData.status === 'canceled' || planData.status === 'past_due' ||
        (planData.status === 'trialing' && planData.days_left !== null && planData.days_left <= 5)
    )

    const today = new Date().toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' })

    if (businessLoading || loading) {
        return (
            <Page>
                <PageHeader title={businessName || 'Inicio'} subtitle={capitalize(today)} />
                <div className="ui-stat-grid">
                    {[0, 1, 2, 3].map(i => (
                        <div key={i} className="ui-stat" aria-hidden="true">
                            <Skeleton variant="text" width="50%" />
                            <Skeleton variant="title" width="70%" />
                        </div>
                    ))}
                </div>
            </Page>
        )
    }

    const quick = [
        { href: '/dashboard/pos', label: 'Nueva venta', icon: 'pos' as const, primary: true },
        { href: '/dashboard/cash', label: stats.cashStatus === 'Abierta' ? 'Ver caja' : 'Abrir caja', icon: 'banknote' as const },
        { href: '/dashboard/orders', label: 'Órdenes', icon: 'receipt' as const },
        { href: '/dashboard/kitchen', label: 'Cocina', icon: 'flame' as const },
        { href: '/dashboard/menu', label: 'Menú', icon: 'book' as const },
        { href: '/dashboard/inventory', label: 'Inventario', icon: 'box' as const },
        { href: '/dashboard/reports', label: 'Reportes', icon: 'fileChart' as const },
    ].filter(q => can(q.href))

    return (
        <Page>
            <PageHeader title={businessName || 'Inicio'} subtitle={capitalize(today)} />

            {planNeedsAttention && planData && (
                <div style={{ marginBottom: 'var(--space-6)' }}>
                    <InlineAlert
                        tone={planData.status === 'trialing' ? 'warning' : 'danger'}
                        title={`${planData.plan_name} · ${getPlanStatusLabel(planData.status)}`}
                        action={<ButtonLink href="/dashboard/settings/plan" size="sm" variant="secondary">Ver mi plan</ButtonLink>}
                    >
                        {planData.days_left !== null && planData.days_left > 0
                            ? `Quedan ${planData.days_left} ${planData.days_left === 1 ? 'día' : 'días'}.`
                            : 'Revisa el estado de tu suscripción.'}
                    </InlineAlert>
                </div>
            )}

            {quick.length > 0 && (
                <Section title="Accesos rápidos" id="accesos">
                    <div className="home-quick">
                        {quick.map(q => (
                            <ButtonLink key={q.href} href={q.href} variant={q.primary ? 'primary' : 'secondary'} size="lg" leadingIcon={q.icon}>
                                {q.label}
                            </ButtonLink>
                        ))}
                    </div>
                </Section>
            )}

            <Section title="Hoy" id="hoy">
                <div className="ui-stat-grid">
                    {seesSales && (
                        <StatCard
                            label="Ventas de hoy"
                            value={money(stats.todaySales)}
                            hint={`${stats.todayOrders} ${stats.todayOrders === 1 ? 'venta' : 'ventas'}${canSwitchBranch && branches.length > 1 ? ' · todas las sucursales' : ''}`}
                            href={can('/dashboard/reports') ? '/dashboard/reports' : undefined}
                        />
                    )}
                    {seesSales && (
                        <StatCard
                            label="Ticket promedio"
                            value={money(ticketPromedio)}
                            hint="Por venta, hoy"
                            href={can('/dashboard/reports') ? '/dashboard/reports' : undefined}
                        />
                    )}
                    {can('/dashboard/cash') && (
                        <StatCard
                            label="Tu turno"
                            value={stats.cashStatus === 'Abierta' ? money(stats.shiftSales) : 'Caja cerrada'}
                            hint={stats.cashStatus === 'Abierta'
                                ? `${stats.shiftOrders} ${stats.shiftOrders === 1 ? 'cobro' : 'cobros'} · fondo ${money(stats.cashAmount)}`
                                : 'Abre tu turno para cobrar'}
                            href="/dashboard/cash"
                        />
                    )}
                    {(can('/dashboard/orders') || can('/dashboard/kitchen')) && (
                        <StatCard
                            label="Órdenes en curso"
                            value={String(stats.pendingOrders)}
                            hint="Abiertas, en preparación o listas"
                            href={can('/dashboard/orders') ? '/dashboard/orders' : '/dashboard/kitchen'}
                        />
                    )}
                </div>
            </Section>
        </Page>
    )
}
