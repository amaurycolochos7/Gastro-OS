'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { Card, StatCard, ListGroup, ListRow } from '@/components/ui/Data'
import { ButtonLink } from '@/components/ui/Button'
import { EmptyState, LoadingState, InlineAlert, ProgressBar } from '@/components/ui/Feedback'

interface DailySales {
    date: string
    total: number
    orders: number
}

interface TopProduct {
    name: string
    quantity: number
    revenue: number
}

interface ExpenseCategory {
    name: string
    total: number
    percentage: number
}

export default function ReportsPage() {
    const { businessId, loading: businessLoading } = useBusiness()
    const [loading, setLoading] = useState(true)
    const [dailySales, setDailySales] = useState<DailySales[]>([])
    const [topProducts, setTopProducts] = useState<TopProduct[]>([])
    const [expenseCategories, setExpenseCategories] = useState<ExpenseCategory[]>([])

    // Financial Metrics
    const [financials, setFinancials] = useState({
        revenue: 0,
        expenses: 0,
        netIncome: 0,
        margin: 0,
        salesCount: 0,
        avgTicket: 0
    })

    const [openOrdersCount, setOpenOrdersCount] = useState(0)

    const supabase = createClient()

    const loadReports = useCallback(async () => {
        if (!businessId) return

        setLoading(true)

        try {
            // Calcular fechas (últimos 7 días) basados en la fecha actual del cliente
            const dates: string[] = []
            for (let i = 6; i >= 0; i--) {
                const date = new Date()
                date.setDate(date.getDate() - i)
                const dateStr = date.toISOString().split('T')[0] // YYYY-MM-DD local approx
                dates.push(dateStr)
            }

            // Fecha de inicio para la query (hace 7 días)
            const startDate = new Date()
            startDate.setDate(startDate.getDate() - 6)
            startDate.setHours(0, 0, 0, 0)
            const startDateStr = startDate.toISOString()

            // ─────────────────────────────────────────────────────────────
            // 1. FUENTE DE VERDAD: Payments (status='paid') -> Ingresos
            // ─────────────────────────────────────────────────────────────
            const { data: payments, error: paymentsError } = await supabase
                .from('payments')
                .select('amount, paid_at, order_id, method')
                .eq('business_id', businessId)
                .eq('status', 'paid')
                .is('deleted_at', null)
                .gte('paid_at', startDateStr)

            if (paymentsError) throw paymentsError

            // Agrupar por día (usando paid_at)
            const salesByDay: Record<string, DailySales> = {}
            dates.forEach(date => {
                salesByDay[date] = { date, total: 0, orders: 0 }
            })

            const paidOrderIds = new Set<string>()
            let totalRevenue = 0

            payments?.forEach(payment => {
                if (!payment.paid_at) return
                const date = payment.paid_at.split('T')[0]

                if (salesByDay[date]) {
                    salesByDay[date].total += payment.amount || 0
                    salesByDay[date].orders += 1
                }

                totalRevenue += payment.amount || 0
                if (payment.order_id) paidOrderIds.add(payment.order_id)
            })

            setDailySales(Object.values(salesByDay))

            // ─────────────────────────────────────────────────────────────
            // 2. GASTOS (Expenses) -> Egresos
            // ─────────────────────────────────────────────────────────────
            const { data: expenses, error: expensesError } = await supabase
                .from('expenses')
                .select('amount, category, created_at')
                .eq('business_id', businessId)
                .is('deleted_at', null)
                .gte('created_at', startDateStr)

            if (expensesError) throw expensesError

            let totalExpenses = 0
            const expensesByCatMap: Record<string, number> = {}

            expenses?.forEach(exp => {
                totalExpenses += exp.amount || 0
                const cat = exp.category || 'Sin categoría'
                expensesByCatMap[cat] = (expensesByCatMap[cat] || 0) + (exp.amount || 0)
            })

            // Calcular porcentajes y ordenar categorías
            const expenseCats: ExpenseCategory[] = Object.entries(expensesByCatMap)
                .map(([name, total]) => ({
                    name,
                    total,
                    percentage: totalExpenses > 0 ? (total / totalExpenses) * 100 : 0
                }))
                .sort((a, b) => b.total - a.total)
                .slice(0, 5) // Top 5 categorías

            setExpenseCategories(expenseCats)

            // ─────────────────────────────────────────────────────────────
            // 3. CALCULO DE UTILIDAD Y MARGENES
            // ─────────────────────────────────────────────────────────────
            const netIncome = totalRevenue - totalExpenses
            const margin = totalRevenue > 0 ? (netIncome / totalRevenue) * 100 : 0
            const totalOrders = payments?.length || 0
            const avgTicket = totalOrders > 0 ? totalRevenue / totalOrders : 0

            setFinancials({
                revenue: totalRevenue,
                expenses: totalExpenses,
                netIncome,
                margin,
                salesCount: totalOrders,
                avgTicket
            })

            // ─────────────────────────────────────────────────────────────
            // 4. TOP PRODUCTOS (Basado en paidOrderIds)
            // ─────────────────────────────────────────────────────────────
            if (paidOrderIds.size > 0) {
                const idsArray = Array.from(paidOrderIds)

                const { data: orderItems, error: itemsError } = await supabase
                    .from('order_items')
                    .select('quantity, price_snapshot, name_snapshot')
                    .in('order_id', idsArray)

                if (itemsError) throw itemsError

                const productStats: Record<string, TopProduct> = {}

                orderItems?.forEach(item => {
                    const name = item.name_snapshot || 'Desconocido'
                    if (!productStats[name]) {
                        productStats[name] = { name, quantity: 0, revenue: 0 }
                    }
                    productStats[name].quantity += item.quantity || 0
                    productStats[name].revenue += (item.quantity || 0) * (item.price_snapshot || 0)
                })

                const sortedProducts = Object.values(productStats)
                    .sort((a, b) => b.quantity - a.quantity)
                    .slice(0, 10)

                setTopProducts(sortedProducts)

                // ─────────────────────────────────────────────────────────────
                // 5. DATA HEALTH
                // ─────────────────────────────────────────────────────────────
                const { count, error: healthError } = await supabase
                    .from('orders')
                    .select('id', { count: 'exact', head: true })
                    .in('id', idsArray)
                    .neq('status', 'CLOSED')
                    .neq('status', 'CANCELLED')

                if (!healthError) {
                    setOpenOrdersCount(count || 0)
                }

            } else {
                setTopProducts([])
                setOpenOrdersCount(0)
            }

        } catch (error) {
            console.error('Error loading reports:', error)
        } finally {
            setLoading(false)
        }
    }, [businessId, supabase])

    useEffect(() => {
        if (!businessLoading && businessId) {
            loadReports()
        }
    }, [businessLoading, businessId, loadReports])

    const getMaxSales = () => Math.max(...dailySales.map(d => d.total), 1)

    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr + 'T12:00:00')
        return date.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' })
    }
    const money = (n: number) => `$${n.toFixed(2)}`

    if (businessLoading || loading) {
        return <Page><PageHeader title="Reportes" subtitle="Últimos 7 días" /><LoadingState label="Calculando reportes…" /></Page>
    }

    return (
        <Page>
            <PageHeader
                title="Reportes"
                subtitle="Últimos 7 días"
                actions={<ButtonLink href="/dashboard/analytics" variant="secondary" leadingIcon="chart">Ver analítica del mes</ButtonLink>}
            />

            <div className="ui-stat-grid">
                <StatCard label="Ingresos" value={money(financials.revenue)} hint={`${financials.salesCount} ${financials.salesCount === 1 ? 'venta' : 'ventas'}`} />
                <StatCard label="Gastos" value={`−${money(financials.expenses)}`} hint="Registrados en el periodo" />
                <StatCard
                    label="Utilidad neta"
                    value={<span style={{ color: financials.netIncome >= 0 ? 'var(--success)' : 'var(--danger)' }}>{financials.netIncome < 0 ? '−' : ''}{money(Math.abs(financials.netIncome))}</span>}
                    hint={`Margen ${financials.margin.toFixed(1)}%`}
                />
                <StatCard label="Ticket promedio" value={money(financials.avgTicket)} />
            </div>

            {openOrdersCount > 0 && (
                <div style={{ marginTop: 'var(--space-4)' }}>
                    <InlineAlert tone="warning" title="Atención operativa">
                        Tienes {openOrdersCount} {openOrdersCount === 1 ? 'venta cobrada' : 'ventas cobradas'} que aún no se cierran en cocina.
                    </InlineAlert>
                </div>
            )}

            <div className="reports-layout">
                <Section title="Ventas por día" id="ventas-dia">
                    <Card pad={false} className="ui-chart">
                        {dailySales.length === 0 ? (
                            <EmptyState compact icon="chart" title="Sin ventas en el periodo" />
                        ) : (
                            <div className="ui-bars" role="img" aria-label="Ventas por día de los últimos 7 días">
                                {dailySales.map(day => (
                                    <div key={day.date} className="ui-bars__col" title={`${money(day.total)} · ${day.orders} ventas`}>
                                        <span className="ui-bars__value">${day.total.toFixed(0)}</span>
                                        <div className="ui-bars__bar" style={{ height: `${Math.max(2, (day.total / getMaxSales()) * 100)}%` }} />
                                        <span className="ui-bars__label">{formatDate(day.date)}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Card>
                </Section>

                <Section title="Gastos por categoría" id="gastos">
                    {expenseCategories.length === 0 ? (
                        <Card>
                            <EmptyState
                                compact
                                icon="receipt"
                                title="Sin gastos registrados"
                                description="GastroOS todavía no tiene una pantalla para capturar gastos; aquí aparecerán los que existan en el sistema."
                            />
                        </Card>
                    ) : (
                        <ListGroup>
                            {expenseCategories.map(cat => (
                                <div key={cat.name} className="ui-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
                                        <span className="ui-row__title">{cat.name}</span>
                                        <span className="ui-row__value">{money(cat.total)} · {cat.percentage.toFixed(0)}%</span>
                                    </div>
                                    <ProgressBar value={cat.percentage} max={100} label={`Gastos de ${cat.name}`} />
                                </div>
                            ))}
                        </ListGroup>
                    )}
                </Section>
            </div>

            <Section title="Productos más vendidos" description="Top 10 del periodo" id="top">
                {topProducts.length === 0 ? (
                    <Card><EmptyState compact icon="package" title="Sin ventas en este periodo" /></Card>
                ) : (
                    <ListGroup>
                        {topProducts.map((product, index) => (
                            <ListRow
                                key={product.name}
                                leading={<span className="ui-avatar ui-avatar--sm tabular">{index + 1}</span>}
                                title={product.name}
                                subtitle={`${product.quantity} unidades`}
                                value={money(product.revenue)}
                            />
                        ))}
                    </ListGroup>
                )}
            </Section>
        </Page>
    )
}
