'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { Card, StatCard, ListGroup, ListRow } from '@/components/ui/Data'
import { Button } from '@/components/ui/Button'
import { FormField, Input, Select, SearchInput, SegmentedControl, normalizeSearch } from '@/components/ui/Field'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/Feedback'
import { money } from '@/lib/cash/report'
import {
    addDays, dayLabel, daysBetween, mxToday, pastMonths, periodLabel, resolveRange,
    type PeriodKey, type Range,
} from '@/lib/reports/period'

type DayRow = { date: string; total: number; orders: number }
type ProductRow = { category: string; cat_pos: number; name: string; qty: number; amount: number }
type BranchRow = { branch_id: string; name: string; revenue: number; orders: number; units: number }
type SalesReport = {
    revenue: number
    orders: number
    units: number
    by_method: Record<string, number>
    by_day: DayRow[]
    by_branch?: BranchRow[]
    products: ProductRow[]
    previous: { revenue: number; orders: number }
}

const METHOD_LABEL: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
const units = (n: number) => `${n} ${n === 1 ? 'unidad' : 'unidades'}`

/** Hasta 62 días se grafica por día; más que eso, por mes (para que las barras se lean). */
function chartBars(days: DayRow[]) {
    if (days.length <= 62) {
        const many = days.length > 10
        const step = Math.ceil(days.length / 10)
        return days.map((d, i) => ({
            key: d.date,
            total: d.total,
            orders: d.orders,
            tip: `${dayLabel(d.date, { weekday: 'long', day: 'numeric', month: 'long' })} · ${money(d.total)} · ${d.orders} ${d.orders === 1 ? 'venta' : 'ventas'}`,
            label: many ? (i % step === 0 ? dayLabel(d.date, { day: 'numeric' }) : '') : dayLabel(d.date, { weekday: 'short', day: 'numeric' }),
            showValue: !many,
        }))
    }
    const byMonth = new Map<string, { total: number; orders: number }>()
    for (const d of days) {
        const k = d.date.slice(0, 7)
        const cur = byMonth.get(k) || { total: 0, orders: 0 }
        cur.total += d.total; cur.orders += d.orders
        byMonth.set(k, cur)
    }
    return Array.from(byMonth.entries()).map(([k, v]) => ({
        key: k,
        total: v.total,
        orders: v.orders,
        tip: `${dayLabel(`${k}-15`, { month: 'long', year: 'numeric' })} · ${money(v.total)}`,
        label: dayLabel(`${k}-15`, { month: 'short' }),
        showValue: byMonth.size <= 10,
    }))
}

export default function ReportsPage() {
    const { businessId, branches, loading: businessLoading } = useBusiness()
    const supabase = useMemo(() => createClient(), [])
    const today = useMemo(() => mxToday(), [])
    const months = useMemo(() => pastMonths(today, 12), [today])

    // 'all' = el negocio completo (suma de todas las sucursales a las que tienes acceso).
    const [branchFilter, setBranchFilter] = useState<string>('all')
    const [period, setPeriod] = useState<PeriodKey>('7d')
    const [custom, setCustom] = useState<Range>({ from: addDays(today, -6), to: today })
    const [report, setReport] = useState<SalesReport | null>(null)
    const [loading, setLoading] = useState(true)
    const [failed, setFailed] = useState(false)
    const [view, setView] = useState<'category' | 'ranking'>('category')
    const [query, setQuery] = useState('')
    const [showAll, setShowAll] = useState(false)
    const reqId = useRef(0)

    const range = resolveRange(period, today, custom)
    const customInvalid = period === 'custom' && (!custom.from || !custom.to || custom.to < custom.from || daysBetween(custom.from, custom.to) > 731 || custom.to > today)
    const label = periodLabel(period, range, today)

    const load = useCallback(async () => {
        if (!businessId || customInvalid) return
        const id = ++reqId.current
        setLoading(true); setFailed(false)
        const { data, error } = await supabase.rpc('get_sales_report', {
            p_business_id: businessId, p_from: range.from, p_to: range.to,
            p_branch_id: branchFilter === 'all' ? null : branchFilter,
        })
        if (id !== reqId.current) return // llegó una respuesta más nueva
        if (error || !data) { setFailed(true); setReport(null) } else { setReport(data as SalesReport) }
        setLoading(false)
    }, [businessId, supabase, range.from, range.to, customInvalid, branchFilter])

    useEffect(() => {
        if (businessLoading) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- carga al cambiar de periodo
        load()
    }, [businessLoading, load])

    const bars = useMemo(() => chartBars(report?.by_day || []), [report])
    const maxBar = Math.max(...bars.map(b => b.total), 1)
    const bestDay = useMemo(() => (report?.by_day || []).reduce<DayRow | null>((b, d) => (d.total > (b?.total ?? 0) ? d : b), null), [report])

    const vsPrevious = (() => {
        if (!report) return undefined
        const prev = report.previous.revenue
        if (prev <= 0) return report.revenue > 0 ? 'Sin ventas en el periodo anterior' : undefined
        const pct = Math.round(((report.revenue - prev) / prev) * 100)
        if (pct === 0) return 'Igual que el periodo anterior'
        return `${Math.abs(pct)}% ${pct > 0 ? 'más' : 'menos'} que el periodo anterior`
    })()

    const q = normalizeSearch(query)
    const matches = (p: ProductRow) => !q || normalizeSearch(`${p.name} ${p.category}`).includes(q)

    const groups = useMemo(() => {
        const map = new Map<string, { category: string; pos: number; rows: ProductRow[] }>()
        for (const p of report?.products || []) {
            if (!matches(p)) continue
            const g = map.get(p.category) || { category: p.category, pos: p.cat_pos, rows: [] }
            g.rows.push(p)
            map.set(p.category, g)
        }
        return Array.from(map.values()).sort((a, b) => a.pos - b.pos)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `matches` depende solo de q
    }, [report, q])

    const ranking = useMemo(
        () => (report?.products || []).filter(p => p.qty > 0 && matches(p)).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name)),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `matches` depende solo de q
        [report, q],
    )
    const rankingShown = showAll || q ? ranking : ranking.slice(0, 10)

    const methodTotal = Object.values(report?.by_method || {}).reduce((a, v) => a + v, 0)

    const periodOptions = (
        <>
            <option value="today">Hoy</option>
            <option value="yesterday">Ayer</option>
            <option value="7d">Últimos 7 días</option>
            <option value="30d">Últimos 30 días</option>
            <option value="this_month">Este mes</option>
            <optgroup label="Meses anteriores">
                {months.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}
            </optgroup>
            <option value="custom">Elegir fechas…</option>
        </>
    )

    return (
        <Page>
            <PageHeader title="Reportes" subtitle={branches.length > 1 ? `${label} · ${branchFilter === 'all' ? 'Todas las sucursales' : (branches.find(b => b.id === branchFilter)?.name ?? '')}` : label} />

            <div className="reports-period">
                {branches.length > 1 && (
                    <FormField label="Sucursal" htmlFor="rep-branch" className="reports-period__select">
                        <Select id="rep-branch" value={branchFilter} onChange={(e) => { setBranchFilter(e.target.value); setShowAll(false) }}>
                            <option value="all">Todas las sucursales</option>
                            {branches.map(b => <option key={b.id} value={b.id}>{b.name}{b.active ? '' : ' (archivada)'}</option>)}
                        </Select>
                    </FormField>
                )}
                <FormField label="Periodo" htmlFor="rep-period" className="reports-period__select">
                    <Select id="rep-period" value={period} onChange={(e) => { setPeriod(e.target.value as PeriodKey); setShowAll(false) }}>
                        {periodOptions}
                    </Select>
                </FormField>
                {period === 'custom' && (
                    <>
                        <FormField label="Desde" htmlFor="rep-from" error={customInvalid ? 'Revisa las fechas' : undefined}>
                            <Input id="rep-from" type="date" max={today} value={custom.from} onChange={(e) => setCustom(c => ({ ...c, from: e.target.value }))} />
                        </FormField>
                        <FormField label="Hasta" htmlFor="rep-to">
                            <Input id="rep-to" type="date" max={today} value={custom.to} onChange={(e) => setCustom(c => ({ ...c, to: e.target.value }))} />
                        </FormField>
                    </>
                )}
            </div>

            {failed ? (
                <ErrorState title="No se pudo cargar el reporte" description="Revisa tu conexión e intenta de nuevo." actions={<Button variant="secondary" onClick={load}>Reintentar</Button>} />
            ) : (loading && !report) || businessLoading ? (
                <LoadingState label="Calculando reporte…" />
            ) : report && (
                <div style={{ opacity: loading ? 0.5 : 1 }} aria-busy={loading}>
                    <div className="ui-stat-grid">
                        <StatCard label="Ingresos" value={money(report.revenue)} hint={vsPrevious || 'Lo cobrado en el periodo'} />
                        <StatCard label="Ventas" value={String(report.orders)} hint={report.orders === 1 ? 'Orden cobrada' : 'Órdenes cobradas'} />
                        <StatCard label="Productos vendidos" value={String(report.units)} hint="Unidades en total" />
                        <StatCard
                            label="Mejor día"
                            value={bestDay && bestDay.total > 0 ? money(bestDay.total) : '—'}
                            hint={bestDay && bestDay.total > 0 ? dayLabel(bestDay.date, { weekday: 'long', day: 'numeric', month: 'long' }) : 'Sin ventas'}
                        />
                    </div>

 
                    {branchFilter === 'all' && (report.by_branch?.length ?? 0) > 1 && (
                        <Section title="Por sucursal" description={`${label} · cómo le fue a cada sucursal`} id="sucursales">
                            <ListGroup>
                                {(report.by_branch || []).map(b => (
                                    <ListRow
                                        key={b.branch_id}
                                        title={b.name}
                                        subtitle={`${b.orders} ${b.orders === 1 ? 'venta' : 'ventas'} · ${units(b.units)}`}
                                        value={money(b.revenue)}
                                    />
                                ))}
                            </ListGroup>
                        </Section>
                    )}

                    <div className="reports-layout">
                        <Section title="Ventas por día" description={label} id="ventas-dia">
                            <Card pad={false} className="ui-chart">
                                {report.revenue === 0 ? (
                                    <EmptyState compact icon="chart" title="Sin ventas en este periodo" description="Prueba con otro periodo." />
                                ) : (
                                    <div className="ui-bars" role="img" aria-label={`Ventas por día. ${label}`}>
                                        {bars.map(b => (
                                            <div key={b.key} className="ui-bars__col" title={b.tip}>
                                                <span className="ui-bars__value">{b.showValue ? `$${b.total.toFixed(0)}` : ''}</span>
                                                <div className="ui-bars__bar" style={{ height: `${Math.max(2, (b.total / maxBar) * 100)}%` }} />
                                                <span className="ui-bars__label">{b.label}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </Card>
                        </Section>

                        <Section title="Cómo pagaron" description="Ingresos por forma de pago" id="metodos">
                            {methodTotal === 0 ? (
                                <Card><EmptyState compact icon="banknote" title="Sin cobros en este periodo" /></Card>
                            ) : (
                                <ListGroup>
                                    {(['cash', 'card', 'transfer'] as const).filter(k => (report.by_method[k] || 0) > 0).map(k => (
                                        <ListRow
                                            key={k}
                                            title={METHOD_LABEL[k]}
                                            subtitle={`${Math.round(((report.by_method[k] || 0) / methodTotal) * 100)}% de los ingresos`}
                                            value={money(report.by_method[k] || 0)}
                                        />
                                    ))}
                                </ListGroup>
                            )}
                        </Section>
                    </div>

                    <Section
                        title="Lo que se vendió"
                        description={`${label} · cuántas piezas de cada producto de tu menú`}
                        id="productos"
                    >
                        {report.orders === 0 ? (
                            <Card><EmptyState compact icon="package" title="Sin ventas en este periodo" description="Elige otro periodo para ver qué se vendió." /></Card>
                        ) : (
                            <>
                                <div className="reports-tools">
                                    <div className="reports-tools__search">
                                        <SearchInput value={query} onChange={setQuery} placeholder="Buscar producto o categoría" label="Buscar producto" />
                                    </div>
                                    <SegmentedControl
                                        label="Ver como"
                                        value={view}
                                        onChange={(v) => { setView(v); setShowAll(false) }}
                                        options={[{ value: 'category', label: 'Por categoría' }, { value: 'ranking', label: 'Más vendidos' }]}
                                    />
                                </div>

                                {view === 'category' ? (
                                    groups.length === 0 ? (
                                        <Card><EmptyState compact icon="search" title="Nada coincide con tu búsqueda" description="Revisa el nombre del producto." /></Card>
                                    ) : groups.map(g => {
                                        const qty = g.rows.reduce((a, r) => a + r.qty, 0)
                                        const amount = g.rows.reduce((a, r) => a + r.amount, 0)
                                        return (
                                            <div key={g.category} className="reports-cat">
                                                <div className="reports-cat__head">
                                                    <h3 className="reports-cat__title">{g.category}</h3>
                                                    <span className="reports-cat__sum">{units(qty)} · {money(amount)}</span>
                                                </div>
                                                <ListGroup>
                                                    {g.rows.map(p => (
                                                        <ListRow
                                                            key={`${g.category}-${p.name}`}
                                                            title={p.name}
                                                            subtitle={p.qty > 0 ? money(p.amount) : 'Sin ventas'}
                                                            value={<span className={`reports-qty${p.qty === 0 ? ' reports-qty--zero' : ''}`}>{p.qty}</span>}
                                                        />
                                                    ))}
                                                </ListGroup>
                                            </div>
                                        )
                                    })
                                ) : ranking.length === 0 ? (
                                    <Card><EmptyState compact icon="search" title="Nada coincide con tu búsqueda" description="Revisa el nombre del producto." /></Card>
                                ) : (
                                    <>
                                        <ListGroup>
                                            {rankingShown.map((p, i) => (
                                                <ListRow
                                                    key={`${p.category}-${p.name}`}
                                                    leading={<span className="ui-avatar ui-avatar--sm tabular">{i + 1}</span>}
                                                    title={p.name}
                                                    subtitle={`${p.category} · ${money(p.amount)}`}
                                                    value={<span className="reports-qty">{p.qty}</span>}
                                                />
                                            ))}
                                        </ListGroup>
                                        {!showAll && !q && ranking.length > 10 && (
                                            <div style={{ marginTop: 'var(--space-3)' }}>
                                                <Button variant="secondary" onClick={() => setShowAll(true)}>Ver los {ranking.length}</Button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </>
                        )}
                    </Section>
                </div>
            )}
        </Page>
    )
}
