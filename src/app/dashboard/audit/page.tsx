'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { AuditLog, AuditEntity } from '@/lib/types'
import { Page, PageHeader } from '@/components/ui/Page'
import { DataTable, ListRow, Pagination, Toolbar, KeyValue } from '@/components/ui/Data'
import { Select } from '@/components/ui/Field'
import { Badge, BadgeTone, EmptyState, LoadingState } from '@/components/ui/Feedback'
import { Drawer } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'

const PAGE_SIZE = 25

const ACTION_OPTIONS = ['create', 'update', 'delete', 'close_register', 'open_register', 'auto_sale', 'refund_payment']
const ENTITY_OPTIONS: AuditEntity[] = ['order', 'payment', 'cash_register', 'cash_movement', 'inventory', 'product', 'branch']

const ENTITY_LABELS: Record<string, string> = {
    order: 'Orden',
    payment: 'Pago',
    cash_register: 'Caja',
    cash_movement: 'Mov. Caja',
    inventory: 'Inventario',
    product: 'Producto',
    branch: 'Sucursal',
}

const ACTION_LABELS: Record<string, string> = {
    create: 'Crear',
    update: 'Actualizar',
    delete: 'Eliminar',
    close_register: 'Cerrar caja',
    open_register: 'Abrir caja',
    auto_sale: 'Venta auto',
    refund_payment: 'Reembolso',
}

const ACTION_TONE: Record<string, BadgeTone> = {
    create: 'success',
    update: 'info',
    delete: 'danger',
    auto_sale: 'accent',
    refund_payment: 'warning',
}

function ActionBadge({ action }: { action: string }) {
    return <Badge tone={ACTION_TONE[action] || 'neutral'}>{ACTION_LABELS[action] || action}</Badge>
}


export default function AuditPage() {
    const { businessId, businessName, role, loading: bizLoading } = useBusiness()
    const supabase = createClient()
    const toast = useToast()

    const [logs, setLogs] = useState<AuditLog[]>([])
    const [loading, setLoading] = useState(true)
    const [page, setPage] = useState(0)
    const [totalCount, setTotalCount] = useState(0)

    const [actionFilter, setActionFilter] = useState('')
    const [entityFilter, setEntityFilter] = useState('')
    const [dateRange, setDateRange] = useState('7')

    const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null)

    const totalPages = Math.ceil(totalCount / PAGE_SIZE)

    const loadLogs = useCallback(async () => {
        if (!businessId) return
        setLoading(true)

        let query = supabase
            .from('audit_logs')
            .select('*', { count: 'exact' })
            .eq('business_id', businessId)
            .order('created_at', { ascending: false })
            .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1)

        if (actionFilter) query = query.eq('action', actionFilter)
        if (entityFilter) query = query.eq('entity', entityFilter)

        if (dateRange) {
            const days = parseInt(dateRange)
            const from = new Date()
            from.setDate(from.getDate() - days)
            from.setHours(0, 0, 0, 0)
            query = query.gte('created_at', from.toISOString())
        }

        const { data, count } = await query
        setLogs(data || [])
        setTotalCount(count || 0)
        setLoading(false)
        // eslint-disable-next-line react-hooks/exhaustive-deps -- mismo patrón original (cliente estable)
    }, [businessId, page, actionFilter, entityFilter, dateRange])

    useEffect(() => {
        if (!bizLoading && businessId) loadLogs()
    }, [bizLoading, businessId, loadLogs])

    // Cambiar un filtro vuelve a la primera página (antes se hacía con un efecto aparte).
    const changeFilter = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLSelectElement>) => {
        setter(e.target.value)
        setPage(0)
    }

    // Nombres del equipo: sin ellos la columna «Usuario» mostraba identificadores.
    const [names, setNames] = useState<Record<string, string>>({})
    useEffect(() => {
        if (!businessId) return
        void fetch('/api/team/names', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (d?.names) setNames(d.names) })
            .catch(() => { /* sin conexión: quedan los datos del propio registro */ })
    }, [businessId])

    const getActorName = (log: AuditLog) => {
        const meta = log.metadata as Record<string, unknown> | null
        if (meta?.actor_name) return meta.actor_name as string
        if (meta?.actor_email) return (meta.actor_email as string).split('@')[0]
        return names[log.actor_user_id] || 'Cuenta eliminada'
    }

    const formatDate = (dateStr: string) => {
        const d = new Date(dateStr)
        return d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    }

    const handleCopyJSON = async (metadata: Record<string, unknown> | null) => {
        if (!metadata) return
        try {
            await navigator.clipboard.writeText(JSON.stringify(metadata, null, 2))
            toast.success('Datos técnicos copiados')
        } catch {
            toast.error('No se pudo copiar en este navegador')
        }
    }

    if (!bizLoading && role !== 'OWNER' && role !== 'ADMIN') {
        return (
            <Page>
                <EmptyState icon="lock" title="No tienes acceso a esta sección" description="La auditoría solo está disponible para propietarios y administradores." />
            </Page>
        )
    }

    return (
        <Page>
            <PageHeader
                title="Auditoría"
                subtitle={`${businessName ? businessName + ' · ' : ''}${totalCount} ${totalCount === 1 ? 'registro' : 'registros'}`}
            />

            <Toolbar>
                <Select aria-label="Filtrar por acción" value={actionFilter} onChange={changeFilter(setActionFilter)}>
                    <option value="">Todas las acciones</option>
                    {ACTION_OPTIONS.map(a => (
                        <option key={a} value={a}>{ACTION_LABELS[a] || a}</option>
                    ))}
                </Select>
                <Select aria-label="Filtrar por tipo de registro" value={entityFilter} onChange={changeFilter(setEntityFilter)}>
                    <option value="">Todos los tipos</option>
                    {ENTITY_OPTIONS.map(e => (
                        <option key={e} value={e}>{ENTITY_LABELS[e] || e}</option>
                    ))}
                </Select>
                <Select aria-label="Periodo" value={dateRange} onChange={changeFilter(setDateRange)}>
                    <option value="1">Hoy</option>
                    <option value="7">Últimos 7 días</option>
                    <option value="30">Últimos 30 días</option>
                    <option value="">Todo el historial</option>
                </Select>
            </Toolbar>

            {loading && logs.length === 0 ? (
                <LoadingState label="Cargando registros…" />
            ) : (
                <DataTable<AuditLog>
                    caption="Registros de auditoría"
                    rows={logs}
                    rowKey={(l) => l.id}
                    onRowClick={(l) => setSelectedLog(l)}
                    empty={<EmptyState icon="shield" title="Sin registros" description="No hay movimientos con estos filtros." />}
                    columns={[
                        { key: 'date', header: 'Fecha', muted: true, render: (l) => <span className="tabular">{formatDate(l.created_at)}</span> },
                        { key: 'user', header: 'Usuario', render: (l) => <strong>{getActorName(l)}</strong> },
                        { key: 'action', header: 'Acción', render: (l) => <ActionBadge action={l.action} /> },
                        { key: 'entity', header: 'Tipo', render: (l) => ENTITY_LABELS[l.entity] || l.entity },
                    ]}
                    renderMobile={(l) => (
                        <ListRow
                            onClick={() => setSelectedLog(l)}
                            title={getActorName(l)}
                            subtitle={`${ENTITY_LABELS[l.entity] || l.entity} · ${formatDate(l.created_at)}`}
                            trailing={<ActionBadge action={l.action} />}
                            chevron
                        />
                    )}
                    footer={totalPages > 1 ? (
                        <Pagination
                            page={page}
                            pageCount={totalPages}
                            onPage={setPage}
                            label={`${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, totalCount)} de ${totalCount}`}
                        />
                    ) : undefined}
                />
            )}

            <Drawer
                open={!!selectedLog}
                onClose={() => setSelectedLog(null)}
                title="Detalle del registro"
                description={selectedLog ? new Date(selectedLog.created_at).toLocaleString('es-MX') : undefined}
            >
                {selectedLog && (
                    <div className="stack">
                        <KeyValue items={[
                            { label: 'Acción', value: <ActionBadge action={selectedLog.action} /> },
                            { label: 'Tipo', value: ENTITY_LABELS[selectedLog.entity] || selectedLog.entity },
                            { label: 'Usuario', value: getActorName(selectedLog) },
                            { label: 'Fecha', value: new Date(selectedLog.created_at).toLocaleString('es-MX') },
                        ]} />

                        <details className="ui-disclosure">
                            <summary>Datos técnicos</summary>
                            <div className="ui-disclosure__body">
                                <KeyValue items={[{ label: 'Identificador', value: <code className="ui-code">{selectedLog.entity_id}</code> }]} />
                                {selectedLog.metadata && (
                                    <>
                                        <pre className="ui-code-block">{JSON.stringify(selectedLog.metadata, null, 2)}</pre>
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            leadingIcon="copy"
                                            onClick={() => handleCopyJSON(selectedLog.metadata as Record<string, unknown>)}
                                        >
                                            Copiar datos técnicos
                                        </Button>
                                    </>
                                )}
                            </div>
                        </details>
                    </div>
                )}
            </Drawer>
        </Page>
    )
}
