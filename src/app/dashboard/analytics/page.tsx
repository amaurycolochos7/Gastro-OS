'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { StatCard, DataTable } from '@/components/ui/Data'
import { Button } from '@/components/ui/Button'
import { EmptyState, LoadingState } from '@/components/ui/Feedback'
import { ListRow } from '@/components/ui/Data'
import { capitalize } from '@/lib/format'

interface ProductSale {
    name: string
    quantity: number
    revenue: number
}

/** Rango: del primer día del mes actual hasta ahora (mismo rango de siempre). */
function monthRange() {
    const now = new Date()
    return {
        firstDay: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
        today: now.toISOString(),
        monthName: now.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }),
    }
}

export default function AnalyticsPage() {
    const { businessId } = useBusiness()
    const supabase = createClient()

    const [productSales, setProductSales] = useState<ProductSale[]>([])
    const [totalRevenue, setTotalRevenue] = useState(0)
    const [totalItemsSold, setTotalItemsSold] = useState(0)
    const [loading, setLoading] = useState(true)
    const [monthName] = useState(() => monthRange().monthName)

    // Corrección: antes `today` se recalculaba en cada render y estaba en las
    // dependencias del useCallback → el efecto se re-ejecutaba sin fin y la
    // página repetía las consultas en bucle. Ahora el rango se calcula al cargar.
    const loadAnalytics = useCallback(async () => {
        if (!businessId) return
        setLoading(true)
        const { firstDay, today } = monthRange()

        // Pagos cobrados del mes actual
        const { data: payments } = await supabase
            .from('payments')
            .select('order_id')
            .eq('business_id', businessId)
            .eq('status', 'paid')
            .gte('paid_at', firstDay)
            .lte('paid_at', today)

        if (!payments || payments.length === 0) {
            setProductSales([])
            setTotalRevenue(0)
            setTotalItemsSold(0)
            setLoading(false)
            return
        }

        const orderIds = payments.map(p => p.order_id)

        const { data: items } = await supabase
            .from('order_items')
            .select('name_snapshot, quantity, price_snapshot')
            .in('order_id', orderIds)

        if (!items || items.length === 0) {
            setProductSales([])
            setTotalRevenue(0)
            setTotalItemsSold(0)
            setLoading(false)
            return
        }

        // Agrupar por producto (misma fórmula de siempre)
        const salesMap = new Map<string, { quantity: number; revenue: number }>()
        let totalRev = 0
        let totalItems = 0

        for (const item of items) {
            const key = item.name_snapshot
            const existing = salesMap.get(key) || { quantity: 0, revenue: 0 }
            existing.quantity += item.quantity
            existing.revenue += item.quantity * item.price_snapshot
            salesMap.set(key, existing)

            totalRev += item.quantity * item.price_snapshot
            totalItems += item.quantity
        }

        const salesArray: ProductSale[] = Array.from(salesMap.entries())
            .map(([name, data]) => ({ name, ...data }))
            .sort((a, b) => b.quantity - a.quantity)

        setProductSales(salesArray)
        setTotalRevenue(totalRev)
        setTotalItemsSold(totalItems)
        setLoading(false)
    }, [businessId, supabase])

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
        loadAnalytics()
    }, [loadAnalytics])

    const money = (n: number) => `$${n.toFixed(2)}`
    const maxQty = productSales[0]?.quantity || 1

    return (
        <Page>
            <PageHeader
                title="Analítica de ventas"
                subtitle={capitalize(monthName)}
                actions={<Button variant="secondary" leadingIcon="refresh" onClick={loadAnalytics} loading={loading}>Actualizar</Button>}
            />

            {loading && productSales.length === 0 ? (
                <LoadingState label="Calculando ventas del mes…" />
            ) : (
                <>
                    <div className="ui-stat-grid">
                        <StatCard label="Ingresos del mes" value={money(totalRevenue)} />
                        <StatCard label="Productos vendidos" value={String(totalItemsSold)} hint="Unidades" />
                        <StatCard label="Productos distintos" value={String(productSales.length)} />
                    </div>

                    <Section title="Ventas por producto" description="Ordenado por unidades vendidas" id="por-producto">
                        <DataTable<ProductSale & { rank: number }>
                            caption="Ventas por producto"
                            rows={productSales.map((p, i) => ({ ...p, rank: i + 1 }))}
                            rowKey={(p) => p.name}
                            empty={<EmptyState icon="chart" title="Sin ventas este mes" description="Las ventas aparecerán a medida que se registren cobros." />}
                            columns={[
                                { key: 'rank', header: '#', width: 48, muted: true, render: (p) => <span className="tabular">{p.rank}</span> },
                                { key: 'name', header: 'Producto', render: (p) => <strong>{p.name}</strong> },
                                {
                                    key: 'share', header: 'Participación', render: (p) => (
                                        <div className="ui-progress" aria-hidden="true" style={{ maxWidth: 220 }}>
                                            <div className="ui-progress__bar" style={{ width: `${Math.round((p.quantity / maxQty) * 100)}%` }} />
                                        </div>
                                    ),
                                },
                                { key: 'qty', header: 'Unidades', numeric: true, render: (p) => p.quantity },
                                { key: 'revenue', header: 'Monto', numeric: true, render: (p) => <strong>{money(p.revenue)}</strong> },
                            ]}
                            renderMobile={(p) => (
                                <ListRow title={`${p.rank}. ${p.name}`} subtitle={`${p.quantity} unidades`} value={money(p.revenue)} />
                            )}
                        />
                    </Section>
                </>
            )}
        </Page>
    )
}
