'use client'

import { useState, useEffect, useRef } from 'react'
import { useToast } from '@/components/ui/Toast'
import { Page, PageHeader } from '@/components/ui/Page'
import { Toolbar, Chips, DataTable, ListRow, ListGroup, KeyValue, SectionHeader } from '@/components/ui/Data'
import { SearchInput, FormField, Textarea, normalizeSearch } from '@/components/ui/Field'
import { Badge, EmptyState, LoadingState, InlineAlert, type BadgeTone } from '@/components/ui/Feedback'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Modal, Drawer } from '@/components/ui/Overlay'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { hasPermission } from '@/lib/permissions'
import TicketPreview from '../pos/TicketPreview'
import { printOrderTicket } from '@/lib/print/client'

interface OrderItem {
    id: string
    name_snapshot: string
    price_snapshot: number
    quantity: number
    notes: string | null
}

interface Order {
    id: string
    folio: string
    status: string
    total_snapshot: number | null
    subtotal_snapshot: number | null
    discount_amount: number | null
    service_type: string
    table_number: string | null
    customer_name?: string | null
    customer_phone?: string | null
    notes: string | null
    created_at: string
}

interface Payment {
    id: string
    order_id: string
    amount: number
    method: string
    status: string
    cash_register_id: string
    created_at: string
}

interface CashRegister {
    id: string
    status: string
}

export default function OrdersPage() {
    const { businessId, branchId, branches, role, userId, loading: businessLoading } = useBusiness()
    const branchPrints = (branches.find((b) => b.id === branchId)?.print_enabled) !== false
    const [permissionOverrides, setPermissionOverrides] = useState<Record<string, string[]>>({})
    const [orders, setOrders] = useState<Order[]>([])
    const [loading, setLoading] = useState(true)
    const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
    const [orderItems, setOrderItems] = useState<OrderItem[]>([])
    const [loadingItems, setLoadingItems] = useState(false)

    // Payments and actions
    const [payments, setPayments] = useState<Payment[]>([])
    const [paidPayment, setPaidPayment] = useState<Payment | null>(null)
    const [currentCashRegister, setCurrentCashRegister] = useState<CashRegister | null>(null)
    const [actionProcessing, setActionProcessing] = useState(false)

    // Modals
    const [showCancelModal, setShowCancelModal] = useState(false)
    const [showVoidModal, setShowVoidModal] = useState(false)
    const [showRefundModal, setShowRefundModal] = useState(false)
    const [cancelReason, setCancelReason] = useState('')
    const [voidReason, setVoidReason] = useState('')
    const [refundReason, setRefundReason] = useState('')

    // Ticket reprint
    const [businessName, setBusinessName] = useState('')
    const [showTicketPreview, setShowTicketPreview] = useState(false)

    // Búsqueda, filtro y paginación controlada (de 50 en 50)
    const [search, setSearch] = useState('')
    const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'done' | 'cancelled'>('all')
    const [pageSize, setPageSize] = useState(50)
    const [loadingMore, setLoadingMore] = useState(false)
    const deepLinkHandled = useRef(false)

    const supabase = createClient()
    const toast = useToast()

    /** Usuario del contexto (sin viaje a Auth); solo si faltara se pregunta a Auth. */
    const currentUser = async (): Promise<{ id: string } | null> => {
        if (userId) return { id: userId }
        const { data: { user } } = await supabase.auth.getUser()
        return user ? { id: user.id } : null
    }

    useEffect(() => {
        if (businessLoading || !businessId) return

        loadOrders()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [businessLoading, businessId, branchId, pageSize])

    // Cargar cash register actual
    useEffect(() => {
        if (!businessId) return

        const loadCashRegister = async () => {
            const { data } = await supabase
                .from('cash_registers')
                .select('id, status')
                .eq('business_id', businessId)
                .eq('branch_id', branchId ?? '')
                .eq('status', 'open')
                .limit(1)
                .single()

            setCurrentCashRegister(data)
        }

        loadCashRegister()
    }, [businessId, branchId])

    // Cargar business name para ticket
    useEffect(() => {
        if (!businessId) return

        const loadBusinessName = async () => {
            const { data } = await supabase
                .from('businesses')
                .select('name, permission_overrides')
                .eq('id', businessId)
                .single()

            if (data) {
                setBusinessName(data.name)
                setPermissionOverrides(data.permission_overrides || {})
            }
        }

        loadBusinessName()
    }, [businessId])

    const loadOrders = async () => {
        if (!businessId) return

        setLoadingMore(true)
        const { data } = await supabase
            .from('orders')
            .select('*')
            .eq('business_id', businessId)
            .eq('branch_id', branchId ?? '')
            .is('deleted_at', null)
            .order('created_at', { ascending: false })
            .limit(pageSize)

        setOrders(data || [])
        setLoading(false)
        setLoadingMore(false)
    }

    // Enlace directo /dashboard/orders?open=ID (desde "Ver orden" del POS).
    // Se valida que la orden exista y sea de este negocio (filtro + RLS) antes de abrirla.
    useEffect(() => {
        if (!businessId || deepLinkHandled.current) return
        const id = new URLSearchParams(window.location.search).get('open')
        if (!id) return
        deepLinkHandled.current = true
        ;(async () => {
            const { data } = await supabase.from('orders').select('*').eq('id', id).eq('business_id', businessId).is('deleted_at', null).maybeSingle()
            if (data) openOrderDetail(data as Order)
            else toast.error('No se encontró esa orden.')
        })()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [businessId])

    const openOrderDetail = async (order: Order) => {
        setSelectedOrder(order)
        setLoadingItems(true)

        // Items y pagos (TODOS, no single) en paralelo: un solo viaje.
        const [{ data: items }, { data: paymentList }] = await Promise.all([
            supabase.from('order_items').select('*, products(categories(name))').eq('order_id', order.id),
            supabase.from('payments').select('*').eq('order_id', order.id).order('paid_at', { ascending: false }),
        ])

        setOrderItems(items || [])
        setPayments(paymentList || [])

        // Derivar paidPayment
        const paid = paymentList?.find(p => p.status === 'paid' && Number(p.amount) > 0) || null
        setPaidPayment(paid)

        setLoadingItems(false)
    }

    const closeOrderDetail = () => {
        setSelectedOrder(null)
        setOrderItems([])
        setPayments([])
        setPaidPayment(null)
        setShowTicketPreview(false)
    }

    // Avisos con el sistema de toasts (antes alert() nativo, hallazgo H13)
    const showToast = (message: string, tone: 'success' | 'error' | 'info' = 'info') => {
        if (tone === 'success') toast.success(message)
        else if (tone === 'error') toast.error(message)
        else toast.info(message)
    }

    // Condiciones de visibilidad (CORREGIDAS para operación real)
    // El estado de la orden/pago define CUÁNDO aplica cada acción; el rol
    // (+ lo que el OWNER haya habilitado en Configuración) define QUIÉN puede verla.
    const canCancel = (selectedOrder?.status === 'OPEN' || selectedOrder?.status === 'IN_PREP') && !paidPayment
        && !!role && hasPermission(role, 'order:cancel', permissionOverrides)
    const canVoid = !!paidPayment && !!currentCashRegister && paidPayment.cash_register_id === currentCashRegister.id
        && !!role && hasPermission(role, 'payment:void', permissionOverrides)
    const canRefund = !!paidPayment && (!currentCashRegister || paidPayment.cash_register_id !== currentCashRegister.id)
        && !!role && hasPermission(role, 'payment:refund', permissionOverrides)
    const canReprint = branchPrints && selectedOrder?.status !== 'CANCELLED' && paidPayment
    // Modificar (también entregados del turno): se hace en Ventas, con devolución o cobro de la diferencia.
    const canModify = !!selectedOrder && selectedOrder.status !== 'CANCELLED' && !!role && hasPermission(role, 'order:create', permissionOverrides)

    // Acción: Cancelar orden (RPC)
    const handleCancelOrder = async () => {
        if (!selectedOrder || !cancelReason.trim()) {
            showToast('Escribe el motivo de la cancelación', 'error')
            return
        }

        setActionProcessing(true)

        const user = await currentUser()
        if (!user) {
            setActionProcessing(false)
            return
        }

        const { data, error } = await supabase.rpc('cancel_order', {
            p_order_id: selectedOrder.id,
            p_cancel_reason: cancelReason.trim(),
            p_user_id: user.id
        })

        if (error) {
            showToast('No se pudo cancelar: ' + error.message, 'error')
            setActionProcessing(false)
            return
        }

        showToast(`Orden ${data.folio} cancelada`, 'success')
        setShowCancelModal(false)
        setCancelReason('')
        setActionProcessing(false)
        closeOrderDetail()
        loadOrders()
    }

    // Acción: Void payment (RPC)
    const handleVoidPayment = async () => {
        if (!paidPayment || !voidReason.trim()) {
            showToast('Escribe el motivo de la anulación', 'error')
            return
        }

        setActionProcessing(true)

        const user = await currentUser()
        if (!user) {
            setActionProcessing(false)
            return
        }

        const { data, error } = await supabase.rpc('void_payment', {
            p_payment_id: paidPayment.id,
            p_void_reason: voidReason.trim(),
            p_user_id: user.id
        })

        if (error) {
            showToast('No se pudo anular el pago: ' + error.message, 'error')
            setActionProcessing(false)
            return
        }

        showToast(`Pago anulado · ${data.folio}`, 'success')
        setShowVoidModal(false)
        setVoidReason('')
        setActionProcessing(false)
        closeOrderDetail()
        loadOrders()
    }

    // Acción: Refund payment (RPC)
    const handleRefundPayment = async () => {
        if (!paidPayment || !refundReason.trim()) {
            showToast('Escribe el motivo del reembolso', 'error')
            return
        }

        setActionProcessing(true)

        const user = await currentUser()
        if (!user) {
            setActionProcessing(false)
            return
        }

        const { data, error } = await supabase.rpc('refund_payment', {
            p_payment_id: paidPayment.id,
            p_refund_reason: refundReason.trim(),
            p_user_id: user.id
        })

        if (error) {
            showToast('No se pudo reembolsar: ' + error.message, 'error')
            setActionProcessing(false)
            return
        }

        showToast(`Reembolso registrado · ${data.folio}`, 'success')
        setShowRefundModal(false)
        setRefundReason('')
        setActionProcessing(false)
        closeOrderDetail()
        loadOrders()
    }

    // Acción: Reimprimir ticket (CORREGIDO: renderiza ticket real)
    const handleReprintTicket = async () => {
        // Con agente de impresión: sale en la impresora del negocio. Sin agente: impresión del navegador.
        if (selectedOrder) {
            const r = await printOrderTicket(selectedOrder.id)
            if (r.mode !== 'browser') { showToast(r.message, r.mode === 'error' ? 'error' : 'success'); return }
        }
        // Mostrar el TicketPreview y luego imprimir
        setShowTicketPreview(true)

        // Esperar render y luego imprimir
        setTimeout(() => {
            window.print()
        }, 100)
    }

    const STATUS_LABEL: Record<string, string> = {
        OPEN: 'Abierta', IN_PREP: 'Preparando', READY: 'Lista', PAID: 'Pagada',
        DELIVERED: 'Entregada', CLOSED: 'Cerrada', CANCELLED: 'Cancelada',
    }
    const STATUS_TONE: Record<string, BadgeTone> = {
        OPEN: 'info', IN_PREP: 'warning', READY: 'success', PAID: 'success',
        DELIVERED: 'neutral', CLOSED: 'neutral', CANCELLED: 'danger',
    }
    const SERVICE_LABEL: Record<string, string> = { dine_in: 'En local', takeaway: 'Para llevar', delivery: 'Domicilio' }
    const METHOD_LABEL: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
    const PAYMENT_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
        paid: { label: 'Pagado', tone: 'success' }, pending: { label: 'Pendiente', tone: 'warning' },
        void: { label: 'Anulado', tone: 'danger' }, refunded: { label: 'Reembolsado', tone: 'neutral' },
    }

    const formatDate = (dateStr: string) =>
        new Date(dateStr).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    const money = (n: number | null | undefined) => `$${(n ?? 0).toFixed(2)}`
    const who = (o: Order) => o.table_number || o.customer_name || '—'

    const term = normalizeSearch(search)
    const visibleOrders = orders.filter((o) => {
        if (statusFilter === 'open' && !['OPEN', 'IN_PREP', 'READY'].includes(o.status)) return false
        if (statusFilter === 'done' && !['PAID', 'DELIVERED', 'CLOSED'].includes(o.status)) return false
        if (statusFilter === 'cancelled' && o.status !== 'CANCELLED') return false
        if (!term) return true
        return [o.folio, o.table_number, o.customer_name, o.customer_phone].some((v) => v && normalizeSearch(String(v)).includes(term))
    })
    const counts = {
        all: orders.length,
        open: orders.filter((o) => ['OPEN', 'IN_PREP', 'READY'].includes(o.status)).length,
        done: orders.filter((o) => ['PAID', 'DELIVERED', 'CLOSED'].includes(o.status)).length,
        cancelled: orders.filter((o) => o.status === 'CANCELLED').length,
    }

    if (businessLoading || loading) {
        return <Page><LoadingState label="Cargando órdenes…" /></Page>
    }

    const reasonModal = (opts: {
        open: boolean; onClose: () => void; title: string; description: React.ReactNode; label: string
        placeholder: string; value: string; onChange: (v: string) => void; onConfirm: () => void; confirmText: string
    }) => (
        <Modal
            open={opts.open}
            onClose={actionProcessing ? undefined : opts.onClose}
            dismissable={!actionProcessing}
            size="sm"
            title={opts.title}
            description={opts.description}
            footer={
                <>
                    <Button variant="secondary" onClick={opts.onClose} disabled={actionProcessing}>Volver</Button>
                    <Button variant="danger" onClick={opts.onConfirm} loading={actionProcessing} disabled={!opts.value.trim()}>{opts.confirmText}</Button>
                </>
            }
        >
            <FormField label={opts.label} htmlFor="reason" hint="Queda registrado en la auditoría.">
                <Textarea id="reason" value={opts.value} onChange={(e) => opts.onChange(e.target.value)} placeholder={opts.placeholder} rows={3} data-autofocus />
            </FormField>
        </Modal>
    )

    return (
        <Page>
            <PageHeader title="Órdenes" subtitle={`${orders.length} ${orders.length === 1 ? 'orden reciente' : 'órdenes recientes'}`} />

            <Toolbar>
                <div className="ui-toolbar__search">
                    <SearchInput value={search} onChange={setSearch} placeholder="Buscar por folio, mesa o cliente" label="Buscar órdenes" />
                </div>
            </Toolbar>
            <Chips
                label="Filtrar por estado"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                    { value: 'all', label: 'Todas', count: counts.all },
                    { value: 'open', label: 'En curso', count: counts.open },
                    { value: 'done', label: 'Pagadas y cerradas', count: counts.done },
                    { value: 'cancelled', label: 'Canceladas', count: counts.cancelled },
                ]}
            />

            <DataTable<Order>
                caption="Órdenes recientes"
                rows={visibleOrders}
                rowKey={(o) => o.id}
                onRowClick={openOrderDetail}
                empty={
                    <EmptyState
                        icon="receipt"
                        title={orders.length === 0 ? 'Aún no hay órdenes' : 'Sin resultados'}
                        description={orders.length === 0 ? 'Las ventas del punto de venta aparecerán aquí.' : 'Prueba con otra búsqueda o filtro.'}
                    />
                }
                columns={[
                    { key: 'folio', header: 'Folio', render: (o) => <strong className="tabular">#{o.folio}</strong> },
                    { key: 'who', header: 'Mesa / cliente', render: (o) => who(o) },
                    { key: 'service', header: 'Servicio', muted: true, render: (o) => SERVICE_LABEL[o.service_type] || o.service_type },
                    { key: 'status', header: 'Estado', render: (o) => <Badge tone={STATUS_TONE[o.status] || 'neutral'} dot>{STATUS_LABEL[o.status] || o.status}</Badge> },
                    { key: 'date', header: 'Fecha', muted: true, render: (o) => formatDate(o.created_at) },
                    { key: 'total', header: 'Total', numeric: true, render: (o) => <strong>{money(o.total_snapshot)}</strong> },
                ]}
                renderMobile={(o) => (
                    <ListRow
                        onClick={() => openOrderDetail(o)}
                        title={<span className="tabular">#{o.folio}{(o.table_number || o.customer_name) ? ` · ${who(o)}` : ''}</span>}
                        subtitle={<>{STATUS_LABEL[o.status] || o.status} · {formatDate(o.created_at)}</>}
                        value={money(o.total_snapshot)}
                        chevron
                    />
                )}
                footer={
                    orders.length >= pageSize ? (
                        <div className="ui-pagination">
                            <span>Mostrando las {orders.length} más recientes</span>
                            <Button variant="secondary" size="sm" onClick={() => setPageSize((n) => n + 50)} loading={loadingMore}>Cargar más</Button>
                        </div>
                    ) : undefined
                }
            />

            {/* Detalle de la orden */}
            <Drawer
                open={!!selectedOrder}
                onClose={closeOrderDetail}
                title={selectedOrder ? `Orden #${selectedOrder.folio}` : ''}
                description={selectedOrder ? `${SERVICE_LABEL[selectedOrder.service_type] || ''} · ${formatDate(selectedOrder.created_at)}` : undefined}
                footer={selectedOrder && (canCancel || canVoid || canRefund || canReprint || canModify) ? (
                    <div className="order-detail__actions">
                        <div className="order-detail__danger">
                            {canCancel && <Button variant="danger-tinted" onClick={() => setShowCancelModal(true)} disabled={actionProcessing}>Cancelar orden</Button>}
                            {canVoid && <Button variant="danger-tinted" onClick={() => setShowVoidModal(true)} disabled={actionProcessing}>Anular pago</Button>}
                            {canRefund && <Button variant="danger-tinted" onClick={() => setShowRefundModal(true)} disabled={actionProcessing}>Reembolsar</Button>}
                        </div>
                        {canModify && <ButtonLink href={`/dashboard/pos?edit=${selectedOrder.id}`} variant="secondary" leadingIcon="edit">Modificar pedido</ButtonLink>}
                        {canReprint && <Button variant="primary" leadingIcon="printer" onClick={handleReprintTicket} disabled={actionProcessing}>Reimprimir ticket</Button>}
                    </div>
                ) : undefined}
            >
                {selectedOrder && (
                    <div className="stack--lg">
                        <div className="order-detail__summary">
                            <Badge tone={STATUS_TONE[selectedOrder.status] || 'neutral'} dot>{STATUS_LABEL[selectedOrder.status] || selectedOrder.status}</Badge>
                            <span className="order-detail__total tabular">{money(selectedOrder.total_snapshot)}</span>
                        </div>

                        <KeyValue items={[
                            { label: 'Mesa / cliente', value: who(selectedOrder) },
                            ...(selectedOrder.customer_phone ? [{ label: 'Teléfono', value: selectedOrder.customer_phone }] : []),
                            { label: 'Servicio', value: SERVICE_LABEL[selectedOrder.service_type] || selectedOrder.service_type },
                            { label: 'Fecha', value: formatDate(selectedOrder.created_at) },
                        ]} />

                        <section>
                            <SectionHeader title="Productos" caps />
                            {loadingItems ? <LoadingState inline label="Cargando productos…" /> : (
                                <ListGroup>
                                    {orderItems.map((item) => (
                                        <ListRow
                                            key={item.id}
                                            title={<><span className="tabular">{item.quantity}×</span> {item.name_snapshot}</>}
                                            subtitle={item.notes || undefined}
                                            value={money(item.price_snapshot * item.quantity)}
                                        />
                                    ))}
                                </ListGroup>
                            )}
                        </section>

                        {selectedOrder.notes && (
                            <InlineAlert tone="neutral" title="Notas">{selectedOrder.notes}</InlineAlert>
                        )}

                        <section>
                            <SectionHeader title="Pagos" caps />
                            {payments.length === 0 ? (
                                <p className="text-muted">Sin pagos registrados.</p>
                            ) : (
                                <ListGroup>
                                    {payments.map((p) => (
                                        <ListRow
                                            key={p.id}
                                            title={METHOD_LABEL[p.method] || p.method}
                                            subtitle={formatDate(p.created_at)}
                                            trailing={<Badge tone={PAYMENT_STATUS[p.status]?.tone || 'neutral'}>{PAYMENT_STATUS[p.status]?.label || p.status}</Badge>}
                                            value={Number(p.amount) < 0 ? `Devolución ${money(-Number(p.amount))}` : money(p.amount)}
                                        />
                                    ))}
                                </ListGroup>
                            )}
                        </section>

                        <div className="order-detail__totals">
                            <div><span>Subtotal</span><span className="tabular">{money(selectedOrder.subtotal_snapshot)}</span></div>
                            {(selectedOrder.discount_amount ?? 0) > 0 && (
                                <div><span>Descuento</span><span className="tabular">−{money(selectedOrder.discount_amount)}</span></div>
                            )}
                            <div className="order-detail__grand"><span>Total</span><span className="tabular">{money(selectedOrder.total_snapshot)}</span></div>
                        </div>
                    </div>
                )}
            </Drawer>

            {reasonModal({
                open: showCancelModal, onClose: () => setShowCancelModal(false),
                title: 'Cancelar orden', description: <>Orden <strong>#{selectedOrder?.folio}</strong>. Esta acción no se puede deshacer.</>,
                label: 'Motivo de la cancelación', placeholder: 'Ej.: el cliente se retiró', value: cancelReason, onChange: setCancelReason,
                onConfirm: handleCancelOrder, confirmText: 'Cancelar orden',
            })}
            {reasonModal({
                open: showVoidModal, onClose: () => setShowVoidModal(false),
                title: 'Anular pago', description: <>Se anula el pago de <strong>{money(paidPayment?.amount)}</strong> de la orden <strong>#{selectedOrder?.folio}</strong> en el turno actual.</>,
                label: 'Motivo de la anulación', placeholder: 'Ej.: cobro duplicado', value: voidReason, onChange: setVoidReason,
                onConfirm: handleVoidPayment, confirmText: 'Anular pago',
            })}
            {reasonModal({
                open: showRefundModal, onClose: () => setShowRefundModal(false),
                title: 'Reembolsar', description: <>Se reembolsa <strong>{money(paidPayment?.amount)}</strong> de la orden <strong>#{selectedOrder?.folio}</strong> (pago de un turno anterior).</>,
                label: 'Motivo del reembolso', placeholder: 'Ej.: producto en mal estado', value: refundReason, onChange: setRefundReason,
                onConfirm: handleRefundPayment, confirmText: 'Reembolsar',
            })}

            {/* TicketPreview para reimprimir */}
            {showTicketPreview && selectedOrder && paidPayment && (
                <TicketPreview
                    businessName={businessName}
                    folio={selectedOrder.folio}
                    date={selectedOrder.created_at}
                    serviceType={selectedOrder.service_type as 'dine_in' | 'takeaway' | 'delivery'}
                    items={orderItems.map(item => ({
                        name: item.name_snapshot,
                        quantity: item.quantity,
                        price: item.price_snapshot,
                        notes: item.notes || undefined,
                        category: (item as unknown as { products?: { categories?: { name: string } | null } | null }).products?.categories?.name ?? null,
                    }))}
                    subtotal={selectedOrder.subtotal_snapshot ?? 0}
                    discountAmount={selectedOrder.discount_amount ?? 0}
                    total={selectedOrder.total_snapshot ?? 0}
                    paymentMethod={paidPayment.method as 'cash' | 'card' | 'transfer'}
                    cashierName="Sistema"
                />
            )}
        </Page>
    )
}
