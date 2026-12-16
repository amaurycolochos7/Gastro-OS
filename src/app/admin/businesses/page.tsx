'use client'

import { useState, useEffect, useMemo, useRef, useCallback, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Page, PageHeader } from '@/components/ui/Page'
import { DataTable, Toolbar, Tabs, KeyValue, ListGroup, ListRow, type Column } from '@/components/ui/Data'
import { Select, SearchInput, FormField, Textarea, Input } from '@/components/ui/Field'
import { Badge, EmptyState, LoadingState, ProgressBar, InlineAlert, StatusIndicator, type BadgeTone } from '@/components/ui/Feedback'
import { Drawer, Modal } from '@/components/ui/Overlay'
import { Button, IconButton } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'

interface Business {
    id: string
    name: string
    type: string
    created_at: string
    deleted_at: string | null
    limits_products: number
    limits_orders_day: number
    limits_users: number
    owner_email: string | null
    sub_status: string | null
    plan_code: string | null
    plan_price: number | null
    trial_end: string | null
    current_period_end: string | null
    admin_assigned: boolean
    usage_products: number
    usage_orders_day: number
    usage_users: number
    last_activity: string | null
}

interface Plan {
    slug: string
    name: string
    price: number
    billing_interval: string
}

interface DrawerData {
    business: {
        id: string; name: string; type: string; operation_mode: string;
        created_at: string; limits_products: number; limits_orders_day: number;
        limits_users: number; limits_storage_mb: number;
        default_keep_float_amount: number; cash_difference_threshold: number;
    }
    subscription: {
        id: string; status: string; plan_code: string; plan_name: string;
        price: number; billing_interval: string; trial_end: string | null;
        period_start: string; period_end: string | null; notes: string | null;
        admin_assigned: boolean; created_at: string; updated_at: string;
        scheduled_plan_slug: string | null; scheduled_plan_at: string | null;
    } | null
    owner: { email: string; user_id: string } | null
    members_count: number
    audit_logs: {
        action: string; entity: string; entity_id: string;
        metadata: Record<string, unknown>; created_at: string; actor_email: string;
    }[]
}

type SortField = 'created_at' | 'period_end' | 'mrr' | 'name'
type SortDir = 'asc' | 'desc'
/** Valor de auditoría en texto llano (un objeto anidado se mostraba como «[object Object]»). */
function plain(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—'
    if (Array.isArray(v)) return v.map(plain).join(', ')
    if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k} ${plain(x)}`).join(', ')
    return String(v)
}

type DrawerTab = 'subscription' | 'limits' | 'activity' | 'operation' | 'actions'

const STATUS_LABELS: Record<string, string> = {
    trialing: 'Trial',
    active: 'Activo',
    past_due: 'Vencido',
    expired: 'Expirado',
    canceled: 'Cancelado',
    suspended: 'Suspendido',
}

const STATUS_TONES: Record<string, BadgeTone> = {
    trialing: 'info',
    active: 'success',
    past_due: 'warning',
    expired: 'danger',
    canceled: 'neutral',
    suspended: 'danger',
}

// --- Upsell signal helper ---
type UpsellSignal = 'at_limit' | 'ready_upsell' | null
const getUpsellSignal = (biz: Business): UpsellSignal => {
    const pPct = biz.limits_products > 0 ? biz.usage_products / biz.limits_products : 0
    const oPct = biz.limits_orders_day > 0 ? biz.usage_orders_day / biz.limits_orders_day : 0
    const uPct = biz.limits_users > 0 ? biz.usage_users / biz.limits_users : 0
    if (pPct >= 0.95 || oPct >= 0.95 || uPct >= 0.95) return 'at_limit'
    if (pPct >= 0.7 || oPct >= 0.7) return 'ready_upsell'
    return null
}

// --- Relative time helper ---
const ONLINE = 'En línea'
const timeAgo = (date: string, justNow: string = ONLINE): string => {
    const now = new Date()
    const d = new Date(date)
    const diffMs = now.getTime() - d.getTime()
    const diffMin = Math.floor(diffMs / 60000)
    if (diffMin < 3) return justNow
    if (diffMin < 60) return `hace ${diffMin} min`
    const diffH = Math.floor(diffMin / 60)
    if (diffH < 24) return `hace ${diffH} h`
    const diffD = Math.floor(diffH / 24)
    if (diffD < 30) return `hace ${diffD} d`
    const diffMo = Math.floor(diffD / 30)
    return `hace ${diffMo} mes${diffMo === 1 ? '' : 'es'}`
}

// --- Subscription-related actions for timeline ---
const SUB_ACTIONS = new Set([
    'assign_plan', 'unassign_plan', 'extend_trial',
    'suspend_business', 'unsuspend_business',
    'schedule_plan_change', 'cancel_scheduled_change',
])

const TIMELINE_ICONS: Record<string, IconName> = {
    assign_plan: 'note',
    unassign_plan: 'ban',
    extend_trial: 'clock',
    suspend_business: 'lock',
    unsuspend_business: 'check',
    schedule_plan_change: 'calendar',
    cancel_scheduled_change: 'x',
}

const SORT_OPTIONS: { value: SortField; label: string }[] = [
    { value: 'created_at', label: 'Fecha de creación' },
    { value: 'period_end', label: 'Vencimiento' },
    { value: 'mrr', label: 'Precio del plan' },
    { value: 'name', label: 'Nombre' },
]

const TYPE_LABELS: Record<string, string> = {
    fast_food: 'Mostrador',
    restaurant: 'Restaurante',
    taqueria: 'Taquería',
    pizzeria: 'Pizzería',
    cafeteria: 'Cafetería',
    other: 'Otro',
}

const MODE_LABELS: Record<string, string> = {
    counter: 'Mostrador',
    restaurant: 'Restaurante',
}

const TAB_ITEMS: { value: DrawerTab; label: string }[] = [
    { value: 'subscription', label: 'Suscripción' },
    { value: 'limits', label: 'Límites' },
    { value: 'activity', label: 'Actividad' },
    { value: 'operation', label: 'Operación' },
    { value: 'actions', label: 'Acciones' },
]

const ACTION_LABELS: Record<string, string> = {
    create: 'Creación',
    update: 'Actualización',
    delete: 'Eliminación',
    close_register: 'Cierre de caja',
    open_register: 'Apertura de caja',
    auto_sale: 'Venta automática',
    refund_payment: 'Reembolso',
    assign_plan: 'Plan asignado',
    unassign_plan: 'Plan desasignado',
    extend_trial: 'Trial extendido',
    suspend_business: 'Negocio suspendido',
    unsuspend_business: 'Negocio reactivado',
    schedule_plan_change: 'Cambio programado',
    cancel_scheduled_change: 'Cambio cancelado',
    delete_business: 'Negocio eliminado',
    restore_business: 'Negocio restaurado',
}

// Confirmation modal types
interface ActionModal {
    type: 'assign' | 'unassign' | 'extend_trial' | 'suspend' | 'unsuspend' | 'schedule_change' | 'delete' | 'restore'
    businessId: string
    businessName: string
    planSlug?: string
    planName?: string
    planPrice?: number
    extraDays?: number
    warning: string
    requiresNote: boolean
    confirmLabel?: string
    membersCount?: number
}

const formatDate = (d: string | null) => {
    if (!d) return '—'
    return new Date(d).toLocaleDateString('es-MX', {
        day: 'numeric', month: 'short', year: 'numeric',
    })
}

const formatDateTime = (d: string | null) => {
    if (!d) return '—'
    return new Date(d).toLocaleString('es-MX', {
        day: 'numeric', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit',
    })
}

const intervalLabel = (interval: string) => interval === 'annual' ? 'año' : interval === 'trial' ? 'trial' : 'mes'

/** Fecha que importa según el estado: fin del trial o fin del periodo pagado. */
const expiryOf = (b: Business): string | null => {
    if (b.sub_status === 'trialing') return b.trial_end
    if (b.sub_status === 'active') return b.current_period_end
    return null
}

function StatusBadge({ biz }: { biz: Pick<Business, 'deleted_at' | 'sub_status'> }) {
    if (biz.deleted_at) return <Badge tone="danger" dot>Eliminado</Badge>
    const s = biz.sub_status || ''
    return <Badge tone={STATUS_TONES[s] || 'outline'} dot>{STATUS_LABELS[s] || 'Sin plan'}</Badge>
}

function Activity({ at }: { at: string | null }) {
    if (!at) return <span className="adm-muted">—</span>
    const text = timeAgo(at)
    if (text === ONLINE) return <StatusIndicator tone="ok" label={ONLINE} pulse />
    return <span className="adm-muted" title={formatDateTime(at)}>{text}</span>
}

function Usage({ biz }: { biz: Business }) {
    const items = [
        { label: 'Productos', used: biz.usage_products, limit: biz.limits_products },
        { label: 'Ventas/día', used: biz.usage_orders_day, limit: biz.limits_orders_day },
        { label: 'Usuarios', used: biz.usage_users, limit: biz.limits_users },
    ]
    return (
        <div className="adm-usage">
            {items.map((u) => (
                <div key={u.label} className="adm-usage__item">
                    <div className="adm-usage__head">
                        <span>{u.label}</span>
                        <span className="tabular">{u.used}/{u.limit}</span>
                    </div>
                    <ProgressBar value={u.used} max={u.limit} label={`${u.label}: ${u.used} de ${u.limit}`} usage />
                </div>
            ))}
        </div>
    )
}

function Signal({ biz }: { biz: Business }) {
    const signal = getUpsellSignal(biz)
    if (signal === 'at_limit') return <Badge tone="danger">Al límite</Badge>
    if (signal === 'ready_upsell') return <Badge tone="accent">Listo para subir de plan</Badge>
    return null
}

function SubHead({ children, danger }: { children: ReactNode; danger?: boolean }) {
    return <h3 className={['adm-subhead', danger && 'adm-subhead--danger'].filter(Boolean).join(' ')}>{children}</h3>
}

export default function AdminBusinessesPage() {
    const toast = useToast()
    const [businesses, setBusinesses] = useState<Business[]>([])
    const [plans, setPlans] = useState<Plan[]>([])
    const [loading, setLoading] = useState(true)
    const [actionLoading, setActionLoading] = useState<string | null>(null)

    // Smart confirmation modal
    const [actionModal, setActionModal] = useState<ActionModal | null>(null)
    const [actionNote, setActionNote] = useState('')

    // Undo (acción de deshacer en el aviso)
    const undoRevertRef = useRef<(() => Promise<void>) | null>(null)

    // Toolbar state
    const [search, setSearch] = useState('')
    const [filterStatus, setFilterStatus] = useState<string>('all')
    const [filterPlan, setFilterPlan] = useState<string>('all')
    const [filterType, setFilterType] = useState<string>('all')
    const [filterExpiry, setFilterExpiry] = useState<number>(0)
    const [sortField, setSortField] = useState<SortField>('created_at')
    const [sortDir, setSortDir] = useState<SortDir>('desc')
    const [showDeleted, setShowDeleted] = useState(false)

    // Drawer state
    const [drawerOpen, setDrawerOpen] = useState(false)
    const [drawerLoading, setDrawerLoading] = useState(false)
    const [drawerData, setDrawerData] = useState<DrawerData | null>(null)
    const [drawerTab, setDrawerTab] = useState<DrawerTab>('subscription')
    const [selectedBizId, setSelectedBizId] = useState<string | null>(null)

    // Delete confirmation state
    const [deleteConfirmName, setDeleteConfirmName] = useState('')

    const supabase = useMemo(() => createClient(), [])

    const loadData = useCallback(async () => {
        const [{ data }, { data: plansData }] = await Promise.all([
            supabase.rpc('admin_list_businesses', { p_include_deleted: showDeleted }),
            supabase
                .from('plans')
                .select('slug, name, price, billing_interval')
                .eq('active', true)
                .neq('slug', 'demo')
                .order('price'),
        ])
        if (data?.success) {
            setBusinesses(data.businesses || [])
        }
        if (plansData) setPlans(plansData)
        setLoading(false)
    }, [supabase, showDeleted])

    // Carga inicial y al cambiar "Papelera".
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        loadData()
    }, [loadData])

    const openDrawer = async (bizId: string) => {
        setSelectedBizId(bizId)
        setDrawerOpen(true)
        setDrawerLoading(true)
        setDrawerTab('subscription')
        setDrawerData(null)

        const { data } = await supabase.rpc('admin_get_business_detail', {
            p_business_id: bizId,
        })

        if (data?.success) {
            setDrawerData(data)
        }
        setDrawerLoading(false)
    }

    // Recarga el detalle sin regresar a la primera pestaña (tras una acción).
    const refreshDrawer = async (bizId: string) => {
        const { data } = await supabase.rpc('admin_get_business_detail', { p_business_id: bizId })
        if (data?.success) setDrawerData(data)
    }

    const closeDrawer = () => {
        setDrawerOpen(false)
        setSelectedBizId(null)
        setDrawerData(null)
    }

    // Filtering + Sorting
    const filteredBusinesses = useMemo(() => {
        let result = [...businesses]
        if (search.trim()) {
            const q = search.toLowerCase()
            result = result.filter((b) =>
                b.name.toLowerCase().includes(q) ||
                (b.owner_email || '').toLowerCase().includes(q) ||
                b.id.toLowerCase().includes(q)
            )
        }
        if (filterStatus !== 'all') {
            result = result.filter((b) => (b.sub_status || 'none') === filterStatus)
        }
        if (filterPlan !== 'all') {
            result = result.filter((b) => b.plan_code === filterPlan)
        }
        if (filterType !== 'all') {
            result = result.filter((b) => b.type === filterType)
        }
        if (filterExpiry > 0) {
            const now = new Date()
            const limit = new Date(now.getTime() + filterExpiry * 24 * 60 * 60 * 1000)
            result = result.filter((b) => {
                const end = b.trial_end || b.current_period_end
                if (!end) return false
                const endDate = new Date(end)
                return endDate <= limit && endDate >= now
            })
        }
        result.sort((a, b) => {
            let cmp = 0
            switch (sortField) {
                case 'created_at':
                    cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime(); break
                case 'period_end': {
                    const aEnd = a.trial_end || a.current_period_end || ''
                    const bEnd = b.trial_end || b.current_period_end || ''
                    cmp = (aEnd ? new Date(aEnd).getTime() : 0) - (bEnd ? new Date(bEnd).getTime() : 0); break
                }
                case 'mrr':
                    cmp = (a.plan_price || 0) - (b.plan_price || 0); break
                case 'name':
                    cmp = a.name.localeCompare(b.name); break
            }
            return sortDir === 'desc' ? -cmp : cmp
        })
        return result
    }, [businesses, search, filterStatus, filterPlan, filterType, filterExpiry, sortField, sortDir])

    // CSV export
    const exportCSV = () => {
        const headers = ['Nombre', 'Owner', 'Tipo', 'Estado', 'Plan', 'Precio', 'Creado', 'Vence/Hasta', 'Productos', 'Órdenes/día', 'Usuarios']
        const rows = filteredBusinesses.map((b) => [
            b.name, b.owner_email || '', TYPE_LABELS[b.type] || b.type,
            STATUS_LABELS[b.sub_status || ''] || 'Sin plan', b.plan_code || '',
            b.plan_price?.toString() || '0', formatDate(b.created_at),
            formatDate(b.trial_end || b.current_period_end),
            b.limits_products.toString(), b.limits_orders_day.toString(), b.limits_users.toString(),
        ])
        const csv = [headers, ...rows]
            .map((row) => row.map((c) => `"${c.replace(/"/g, '""')}"`).join(','))
            .join('\n')
        const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `gastro-negocios-${new Date().toISOString().slice(0, 10)}.csv`
        a.click()
        URL.revokeObjectURL(url)
    }

    // ======= Safe Action Helpers =======

    // Build smart warning message based on context
    const buildWarning = (type: 'assign' | 'unassign', biz: Business, plan?: Plan): string => {
        if (type === 'unassign') {
            return `Esto cancelará la suscripción de "${biz.name}" y podría bloquear funcionalidades activas del negocio (productos, órdenes, usuarios).`
        }
        // Assign — check if downgrade
        if (plan && biz.plan_price && plan.price < biz.plan_price) {
            return `Estás cambiando a un plan de menor precio ($${plan.price} vs $${biz.plan_price}). Esto cambiará los límites y podría bloquear funciones que excedan el nuevo plan.`
        }
        if (plan && (plan.slug.includes('premium'))) {
            return `Vas a activar Premium para "${biz.name}". Esto aplicará nuevos límites y el negocio tendrá acceso completo.`
        }
        return `Esto cambiará el plan y los límites de "${biz.name}". Cualquier funcionalidad que exceda los nuevos límites se verá afectada.`
    }

    // Determine if note is required
    const isNoteRequired = (type: 'assign' | 'unassign', planSlug?: string): boolean => {
        if (type === 'unassign') return true
        if (planSlug?.includes('premium')) return true
        return false
    }

    // Open smart confirmation modal for assigning
    const requestAssignPlan = (businessId: string, plan: Plan) => {
        const biz = businesses.find((b) => b.id === businessId)
        if (!biz) return
        setActionNote('')
        setActionModal({
            type: 'assign',
            businessId,
            businessName: biz.name,
            planSlug: plan.slug,
            planName: plan.name,
            planPrice: plan.price,
            warning: buildWarning('assign', biz, plan),
            requiresNote: isNoteRequired('assign', plan.slug),
        })
    }

    // Open smart confirmation modal for unassigning
    const requestUnassignPlan = (businessId: string, businessName: string) => {
        const biz = businesses.find((b) => b.id === businessId)
        if (!biz) return
        setActionNote('')
        setActionModal({
            type: 'unassign',
            businessId,
            businessName,
            warning: buildWarning('unassign', biz),
            requiresNote: true,
        })
    }

    // Extend trial
    const requestExtendTrial = (businessId: string, businessName: string, days: number) => {
        setActionNote('')
        setActionModal({
            type: 'extend_trial',
            businessId,
            businessName,
            extraDays: days,
            warning: `Se extenderá el trial de "${businessName}" por ${days} días. El negocio mantendrá acceso completo durante ese tiempo.`,
            requiresNote: true,
            confirmLabel: `Sí, extender ${days} días`,
        })
    }

    // Suspend
    const requestSuspend = (businessId: string, businessName: string) => {
        setActionNote('')
        setActionModal({
            type: 'suspend',
            businessId,
            businessName,
            warning: `Vas a SUSPENDER el acceso de "${businessName}". El negocio no podrá operar hasta que se reactive manualmente.`,
            requiresNote: true,
            confirmLabel: 'Sí, suspender',
        })
    }

    // Unsuspend
    const requestUnsuspend = (businessId: string, businessName: string) => {
        setActionNote('')
        setActionModal({
            type: 'unsuspend',
            businessId,
            businessName,
            warning: `Se reactivará "${businessName}". El estado se restaurará según sus fechas de suscripción.`,
            requiresNote: false,
            confirmLabel: 'Sí, reactivar',
        })
    }

    // Schedule plan change
    const requestScheduleChange = (businessId: string, businessName: string, plan: Plan) => {
        setActionNote('')
        setActionModal({
            type: 'schedule_change',
            businessId,
            businessName,
            planSlug: plan.slug,
            planName: plan.name,
            planPrice: plan.price,
            warning: `El cambio a "${plan.name}" se aplicará al final del periodo actual, sin interrumpir el servicio.`,
            requiresNote: false,
            confirmLabel: `Programar cambio a ${plan.name}`,
        })
    }

    // Cancel scheduled change (direct, no modal needed)
    const cancelScheduledChange = async (businessId: string) => {
        setActionLoading(businessId)
        const { data } = await supabase.rpc('admin_cancel_scheduled_change', {
            p_business_id: businessId,
        })
        if (data?.success) {
            toast.success(data.message)
            loadData()
            if (selectedBizId === businessId) refreshDrawer(businessId)
        } else {
            toast.error(data?.message || 'Error desconocido')
        }
        setActionLoading(null)
    }

    // Delete business (danger zone — double confirmation)
    const requestDeleteBusiness = (businessId: string, businessName: string) => {
        const biz = businesses.find((b) => b.id === businessId)
        if (!biz) return
        setActionNote('')
        setDeleteConfirmName('')
        setActionModal({
            type: 'delete',
            businessId,
            businessName,
            warning: `Esto ELIMINARÁ "${businessName}" de forma PERMANENTE e IRREVERSIBLE: se borran el negocio y todos sus datos (órdenes, pagos, inventario, etc.), y se borran por completo las cuentas de los usuarios que no tengan otro negocio activo — podrán registrarse de cero después si quieren. No hay "Restaurar" para esto.`,
            requiresNote: true,
            confirmLabel: 'Eliminar negocio',
            membersCount: biz.usage_users,
        })
    }

    // Restore business
    const requestRestoreBusiness = (businessId: string, businessName: string) => {
        setActionNote('')
        setActionModal({
            type: 'restore',
            businessId,
            businessName,
            warning: `Se restaurará "${businessName}". Se reactivarán las membresías desactivadas por eliminación y se restaurará la suscripción según las fechas vigentes.`,
            requiresNote: false,
            confirmLabel: 'Restaurar negocio',
        })
    }

    // Deshacer: el aviso muestra "Deshacer" durante 10 s.
    const handleUndo = useCallback(async () => {
        const revert = undoRevertRef.current
        undoRevertRef.current = null
        if (revert) await revert()
    }, [])

    const offerUndo = (message: string, revertFn: () => Promise<void>) => {
        undoRevertRef.current = revertFn
        toast.show(message, { tone: 'success', duration: 10000, action: { label: 'Deshacer', onClick: handleUndo } })
    }

    const afterChange = (businessId: string) => {
        loadData()
        if (selectedBizId === businessId) refreshDrawer(businessId)
    }

    // Execute confirmed action
    const executeAction = async () => {
        if (!actionModal) return
        if (actionModal.requiresNote && !actionNote.trim()) return

        const { type, businessId, planSlug } = actionModal
        const previousPlan = businesses.find((b) => b.id === businessId)?.plan_code || null
        const note = actionNote.trim() || 'Acción desde admin panel'
        const bizName = actionModal.businessName

        setActionModal(null)
        setActionNote('')
        setDeleteConfirmName('')
        setActionLoading(businessId)

        if (type === 'assign' && planSlug) {
            const { data } = await supabase.rpc('admin_assign_plan', {
                p_business_id: businessId,
                p_plan_slug: planSlug,
                p_notes: note,
            })
            if (data?.success) {
                afterChange(businessId)
                // Deshacer = reasignar el plan anterior o quitar el plan
                offerUndo(`Plan asignado a ${bizName}`, async () => {
                    if (previousPlan) {
                        await supabase.rpc('admin_assign_plan', {
                            p_business_id: businessId,
                            p_plan_slug: previousPlan,
                            p_notes: `Undo: revertido desde ${planSlug} a ${previousPlan}`,
                        })
                    } else {
                        await supabase.rpc('admin_unassign_plan', {
                            p_business_id: businessId,
                            p_notes: `Undo: revertido (se removió ${planSlug})`,
                        })
                    }
                    toast.success('Acción revertida correctamente')
                    afterChange(businessId)
                })
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        if (type === 'unassign') {
            const { data } = await supabase.rpc('admin_unassign_plan', {
                p_business_id: businessId,
                p_notes: note,
            })
            if (data?.success) {
                afterChange(businessId)
                if (previousPlan) {
                    offerUndo(`Plan desasignado de ${bizName}`, async () => {
                        await supabase.rpc('admin_assign_plan', {
                            p_business_id: businessId,
                            p_plan_slug: previousPlan,
                            p_notes: `Undo: re-asignado ${previousPlan}`,
                        })
                        toast.success('Acción revertida correctamente')
                        afterChange(businessId)
                    })
                } else {
                    toast.success(data.message)
                }
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        // Extend trial
        if (type === 'extend_trial' && actionModal.extraDays) {
            const { data } = await supabase.rpc('admin_extend_trial', {
                p_business_id: businessId,
                p_days: actionModal.extraDays,
                p_notes: note,
            })
            if (data?.success) {
                toast.success(data.message)
                afterChange(businessId)
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        // Suspend
        if (type === 'suspend') {
            const { data } = await supabase.rpc('admin_suspend_business', {
                p_business_id: businessId,
                p_notes: note,
            })
            if (data?.success) {
                toast.success(data.message)
                afterChange(businessId)
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        // Unsuspend
        if (type === 'unsuspend') {
            const { data } = await supabase.rpc('admin_unsuspend_business', {
                p_business_id: businessId,
                p_notes: note,
            })
            if (data?.success) {
                toast.success(data.message)
                afterChange(businessId)
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        // Schedule plan change
        if (type === 'schedule_change' && planSlug) {
            const { data } = await supabase.rpc('admin_schedule_plan_change', {
                p_business_id: businessId,
                p_plan_slug: planSlug,
                p_notes: note,
            })
            if (data?.success) {
                toast.success(data.message)
                afterChange(businessId)
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        // Delete business
        if (type === 'delete') {
            const { data } = await supabase.rpc('admin_delete_business', {
                p_business_id: businessId,
                p_notes: note,
            })
            if (data?.success) {
                toast.success(data.message)
                closeDrawer()
                loadData()
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        // Restore business
        if (type === 'restore') {
            const { data } = await supabase.rpc('admin_restore_business', {
                p_business_id: businessId,
                p_notes: note || 'Restaurado desde admin panel',
            })
            if (data?.success) {
                toast.success(data.message)
                closeDrawer()
                loadData()
            } else {
                toast.error(data?.message || 'Error desconocido')
            }
        }

        setActionLoading(null)
    }

    const closeActionModal = () => {
        setActionModal(null)
        setActionNote('')
        setDeleteConfirmName('')
    }

    const uniqueTypes = useMemo(() => Array.from(new Set(businesses.map((b) => b.type))), [businesses])
    const uniquePlans = useMemo(() => Array.from(new Set(businesses.map((b) => b.plan_code).filter(Boolean) as string[])), [businesses])

    const activeFilters = [
        filterStatus !== 'all', filterPlan !== 'all', filterType !== 'all',
        filterExpiry > 0, search.trim() !== '',
    ].filter(Boolean).length

    const clearFilters = () => {
        setSearch(''); setFilterStatus('all'); setFilterPlan('all')
        setFilterType('all'); setFilterExpiry(0)
        setSortField('created_at'); setSortDir('desc')
    }

    // Get business data for drawer actions
    const selectedBiz = businesses.find((b) => b.id === selectedBizId)
    const busy = !!selectedBiz && actionLoading === selectedBiz.id

    if (loading) {
        return <LoadingState label="Cargando negocios…" />
    }

    const columns: Column<Business>[] = [
        {
            key: 'name',
            header: 'Negocio',
            render: (b) => (
                <div className="adm-biz">
                    <span className="adm-biz__name">{b.name}</span>
                    <span className="adm-biz__sub">{b.owner_email || 'Sin dueño'} · {TYPE_LABELS[b.type] || b.type}</span>
                </div>
            ),
        },
        { key: 'status', header: 'Estado', render: (b) => <StatusBadge biz={b} /> },
        { key: 'plan', header: 'Plan', render: (b) => b.plan_code || <span className="adm-muted">—</span> },
        { key: 'expiry', header: 'Vence', muted: true, render: (b) => formatDate(expiryOf(b)) },
        { key: 'mrr', header: 'MRR', numeric: true, render: (b) => `$${b.plan_price || 0}` },
        { key: 'activity', header: 'Actividad', render: (b) => <Activity at={b.last_activity} /> },
        {
            key: 'usage',
            header: 'Uso',
            width: 220,
            render: (b) => (
                <div className="adm-usage-cell">
                    <Usage biz={b} />
                    <Signal biz={b} />
                </div>
            ),
        },
    ]

    const renderMobile = (b: Business) => (
        <button type="button" className="adm-card" onClick={() => openDrawer(b.id)}>
            <span className="adm-card__head">
                <span className="adm-biz__name">{b.name}</span>
                <StatusBadge biz={b} />
            </span>
            <span className="adm-biz__sub">{b.owner_email || 'Sin dueño'}</span>
            <span className="adm-card__meta">
                <span>{b.plan_code || 'Sin plan'} · ${b.plan_price || 0}</span>
                {expiryOf(b) && <span>Vence {formatDate(expiryOf(b))}</span>}
                <Activity at={b.last_activity} />
            </span>
            <Usage biz={b} />
            <Signal biz={b} />
        </button>
    )

    // Botones de plan (asignar o programar)
    const planButton = (plan: Plan, onClick: () => void, current?: boolean) => (
        <button
            key={plan.slug}
            type="button"
            className={['adm-plan', current && 'is-current'].filter(Boolean).join(' ')}
            onClick={onClick}
            disabled={busy || current}
            aria-pressed={current || undefined}
        >
            <span className="adm-plan__name">
                {current && <Icon name="check" size={16} />}
                {plan.name}
            </span>
            <span className="adm-plan__price">${plan.price}/{intervalLabel(plan.billing_interval)}</span>
        </button>
    )

    const dangerType = actionModal && ['unassign', 'suspend', 'delete'].includes(actionModal.type)

    return (
        <Page width="wide">
            <PageHeader
                title="Negocios"
                subtitle={`${filteredBusinesses.length}${filteredBusinesses.length !== businesses.length ? ` de ${businesses.length}` : ''} ${showDeleted ? 'en total, incluidos los eliminados' : 'negocios'}`}
                actions={
                    <>
                        <Button
                            variant={showDeleted ? 'danger-tinted' : 'secondary'}
                            leadingIcon="trash"
                            aria-pressed={showDeleted}
                            onClick={() => setShowDeleted(!showDeleted)}
                        >
                            {showDeleted ? 'Ocultar eliminados' : 'Ver eliminados'}
                        </Button>
                        <Button variant="secondary" leadingIcon="download" onClick={exportCSV}>
                            Exportar CSV
                        </Button>
                    </>
                }
            />

            <Toolbar className="adm-toolbar">
                <SearchInput
                    className="ui-toolbar__search"
                    value={search}
                    onChange={setSearch}
                    placeholder="Buscar por nombre, correo o ID"
                    label="Buscar negocios"
                />
                <Select aria-label="Filtrar por estado" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                    <option value="all">Todos los estados</option>
                    <option value="trialing">Trial</option>
                    <option value="active">Activo</option>
                    <option value="expired">Expirado</option>
                    <option value="past_due">Vencido</option>
                    <option value="canceled">Cancelado</option>
                    <option value="suspended">Suspendido</option>
                    <option value="none">Sin plan</option>
                </Select>
                <Select aria-label="Filtrar por plan" value={filterPlan} onChange={(e) => setFilterPlan(e.target.value)}>
                    <option value="all">Todos los planes</option>
                    {uniquePlans.map((p) => <option key={p} value={p}>{p}</option>)}
                </Select>
                <Select aria-label="Filtrar por tipo" value={filterType} onChange={(e) => setFilterType(e.target.value)}>
                    <option value="all">Todos los tipos</option>
                    {uniqueTypes.map((t) => <option key={t} value={t}>{TYPE_LABELS[t] || t}</option>)}
                </Select>
                <Select aria-label="Filtrar por vencimiento" value={filterExpiry} onChange={(e) => setFilterExpiry(Number(e.target.value))}>
                    <option value={0}>Cualquier vencimiento</option>
                    <option value={7}>Vence en 7 días</option>
                    <option value={15}>Vence en 15 días</option>
                    <option value={30}>Vence en 30 días</option>
                </Select>
                <span className="adm-sort">
                    <Select aria-label="Ordenar por" value={sortField} onChange={(e) => setSortField(e.target.value as SortField)}>
                        {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </Select>
                    <IconButton
                        variant="secondary"
                        icon={sortDir === 'asc' ? 'chevronUp' : 'chevronDown'}
                        label={sortDir === 'asc' ? 'Orden ascendente (cambiar a descendente)' : 'Orden descendente (cambiar a ascendente)'}
                        onClick={() => setSortDir((d) => d === 'asc' ? 'desc' : 'asc')}
                    />
                </span>
                {activeFilters > 0 && (
                    <Button variant="plain" onClick={clearFilters}>Limpiar filtros ({activeFilters})</Button>
                )}
            </Toolbar>

            <DataTable
                columns={columns}
                rows={filteredBusinesses}
                rowKey={(b) => b.id}
                onRowClick={(b) => openDrawer(b.id)}
                renderMobile={renderMobile}
                caption="Negocios registrados"
                empty={
                    businesses.length === 0 ? (
                        <EmptyState icon="building" title="No hay negocios registrados" />
                    ) : (
                        <EmptyState
                            icon="search"
                            title="Sin resultados"
                            description="Ningún negocio coincide con los filtros actuales."
                            actions={<Button variant="secondary" onClick={clearFilters}>Limpiar filtros</Button>}
                        />
                    )
                }
            />

            {/* =================== DETALLE DEL NEGOCIO =================== */}
            <Drawer
                open={drawerOpen}
                onClose={closeDrawer}
                wide
                title={selectedBiz?.name || 'Negocio'}
                description={selectedBiz ? <><StatusBadge biz={selectedBiz} /> <span className="adm-muted">{selectedBiz.owner_email || 'Sin dueño'}</span></> : undefined}
                headerExtra={
                    <div className="adm-tabs">
                        <Tabs value={drawerTab} onChange={setDrawerTab} tabs={TAB_ITEMS} label="Secciones del negocio" />
                    </div>
                }
            >
                {drawerLoading ? (
                    <LoadingState label="Cargando…" />
                ) : !drawerData ? (
                    <EmptyState icon="alert" title="No se pudo cargar el detalle" compact
                        actions={selectedBizId ? <Button variant="secondary" onClick={() => openDrawer(selectedBizId)}>Reintentar</Button> : undefined} />
                ) : (
                    <div className="stack">
                        {/* Suscripción */}
                        {drawerTab === 'subscription' && (drawerData.subscription ? (
                            <>
                                <KeyValue items={[
                                    { label: 'Plan', value: drawerData.subscription.plan_name || drawerData.subscription.plan_code },
                                    { label: 'Estado', value: <Badge tone={STATUS_TONES[drawerData.subscription.status] || 'outline'} dot>{STATUS_LABELS[drawerData.subscription.status] || drawerData.subscription.status}</Badge> },
                                    { label: 'Precio', value: `$${drawerData.subscription.price} MXN/${intervalLabel(drawerData.subscription.billing_interval)}` },
                                    { label: 'Asignado por admin', value: drawerData.subscription.admin_assigned ? 'Sí' : 'No (automático)' },
                                ]} />
                                <SubHead>Periodos</SubHead>
                                <KeyValue items={[
                                    { label: 'Inicio del periodo', value: formatDate(drawerData.subscription.period_start) },
                                    { label: 'Fin del periodo', value: formatDate(drawerData.subscription.period_end) },
                                    ...(drawerData.subscription.trial_end ? [{ label: 'Fin del trial', value: formatDate(drawerData.subscription.trial_end) }] : []),
                                    { label: 'Creado', value: formatDateTime(drawerData.subscription.created_at) },
                                    { label: 'Última actualización', value: formatDateTime(drawerData.subscription.updated_at) },
                                ]} />
                                {drawerData.subscription.notes && (
                                    <>
                                        <SubHead>Notas</SubHead>
                                        <p className="adm-notes">{drawerData.subscription.notes}</p>
                                    </>
                                )}
                                {(() => {
                                    const subLogs = drawerData.audit_logs.filter(l => SUB_ACTIONS.has(l.action))
                                    if (subLogs.length === 0) return null
                                    return (
                                        <>
                                            <SubHead>Historial de cambios</SubHead>
                                            <ol className="adm-timeline">
                                                {subLogs.map((log, idx) => {
                                                    const meta = (log.metadata || {}) as Record<string, unknown>
                                                    const notes = meta.notes as string | undefined
                                                    const details: string[] = []
                                                    if (meta.days_added) details.push(`+${meta.days_added} días`)
                                                    if (meta.new_trial_end) details.push(`hasta ${formatDate(meta.new_trial_end as string)}`)
                                                    if (meta.previous_status) details.push(`de: ${STATUS_LABELS[meta.previous_status as string] || meta.previous_status}`)
                                                    if (meta.restored_status) details.push(`a: ${STATUS_LABELS[meta.restored_status as string] || meta.restored_status}`)
                                                    if (meta.scheduled_plan) details.push(`→ ${meta.scheduled_plan}`)
                                                    if (meta.canceled_plan) details.push(`cancelado: ${meta.canceled_plan}`)
                                                    return (
                                                        <li key={idx} className="adm-timeline__item">
                                                            <span className="adm-timeline__icon" aria-hidden="true">
                                                                <Icon name={TIMELINE_ICONS[log.action] || 'note'} size={16} />
                                                            </span>
                                                            <div className="adm-timeline__body">
                                                                <div className="adm-timeline__head">
                                                                    <strong>{ACTION_LABELS[log.action] || log.action}</strong>
                                                                    <span className="adm-muted" title={formatDateTime(log.created_at)}>{timeAgo(log.created_at, 'Hace un momento')}</span>
                                                                </div>
                                                                <div className="adm-muted">{log.actor_email || 'Sistema'}</div>
                                                                {details.length > 0 && <div className="adm-timeline__details">{details.join(' · ')}</div>}
                                                                {notes && <div className="adm-timeline__note"><Icon name="message" size={16} /> {notes}</div>}
                                                            </div>
                                                        </li>
                                                    )
                                                })}
                                            </ol>
                                        </>
                                    )
                                })()}
                            </>
                        ) : (
                            <EmptyState icon="card" title="Sin suscripción activa" compact />
                        ))}

                        {/* Límites */}
                        {drawerTab === 'limits' && (
                            <>
                                <KeyValue items={[
                                    { label: 'Productos', value: drawerData.business.limits_products },
                                    { label: 'Órdenes por día', value: drawerData.business.limits_orders_day },
                                    { label: 'Usuarios', value: drawerData.business.limits_users },
                                    { label: 'Almacenamiento', value: `${drawerData.business.limits_storage_mb} MB` },
                                ]} />
                                <SubHead>Configuración de caja</SubHead>
                                <KeyValue items={[
                                    { label: 'Fondo fijo', value: `$${drawerData.business.default_keep_float_amount}` },
                                    { label: 'Umbral de diferencia', value: `$${drawerData.business.cash_difference_threshold}` },
                                ]} />
                            </>
                        )}

                        {/* Actividad */}
                        {drawerTab === 'activity' && (drawerData.audit_logs.length > 0 ? (
                            <ListGroup>
                                {drawerData.audit_logs.map((log, idx) => (
                                    <ListRow
                                        key={idx}
                                        title={<>{ACTION_LABELS[log.action] || log.action} <span className="adm-muted">· {log.entity}</span></>}
                                        subtitle={
                                            <>
                                                {log.actor_email || 'Sistema'} · {formatDateTime(log.created_at)}
                                                {log.metadata && Object.keys(log.metadata).length > 0 && (
                                                    <span className="adm-meta">
                                                        {Object.entries(log.metadata).slice(0, 4).map(([k, v]) => `${k}: ${plain(v)}`).join(' · ')}
                                                    </span>
                                                )}
                                            </>
                                        }
                                    />
                                ))}
                            </ListGroup>
                        ) : (
                            <EmptyState icon="list" title="Sin actividad registrada" compact />
                        ))}

                        {/* Operación */}
                        {drawerTab === 'operation' && (
                            <>
                                <KeyValue items={[
                                    { label: 'Modo de operación', value: MODE_LABELS[drawerData.business.operation_mode] || drawerData.business.operation_mode },
                                    { label: 'Tipo de negocio', value: TYPE_LABELS[drawerData.business.type] || drawerData.business.type },
                                    { label: 'Fecha de registro', value: formatDateTime(drawerData.business.created_at) },
                                ]} />
                                <SubHead>Dueño</SubHead>
                                <KeyValue items={[
                                    { label: 'Correo', value: drawerData.owner?.email || 'Sin dueño' },
                                    { label: 'Miembros del equipo', value: drawerData.members_count },
                                ]} />
                                {drawerData.owner?.user_id && (
                                    <>
                                        <SubHead>Identificadores</SubHead>
                                        <KeyValue items={[
                                            { label: 'ID del negocio', value: <code className="ui-code">{drawerData.business.id}</code> },
                                            { label: 'ID del dueño', value: <code className="ui-code">{drawerData.owner.user_id}</code> },
                                        ]} />
                                    </>
                                )}
                            </>
                        )}

                        {/* Acciones */}
                        {drawerTab === 'actions' && selectedBiz && (
                            <>
                                {(selectedBiz.sub_status === 'trialing' || selectedBiz.sub_status === 'expired' || selectedBiz.sub_status === 'canceled') && (
                                    <>
                                        <SubHead>Extender trial</SubHead>
                                        <div className="adm-actions">
                                            {[3, 7, 14].map((days) => (
                                                <Button key={days} variant="secondary" disabled={busy} onClick={() => requestExtendTrial(selectedBiz.id, selectedBiz.name, days)}>
                                                    +{days} días
                                                </Button>
                                            ))}
                                        </div>
                                    </>
                                )}

                                <SubHead>Asignar plan (inmediato)</SubHead>
                                <div className="adm-plans">
                                    {plans.map((plan) => planButton(plan, () => requestAssignPlan(selectedBiz.id, plan), selectedBiz.plan_code === plan.slug))}
                                </div>

                                {selectedBiz.sub_status && !['canceled', 'suspended'].includes(selectedBiz.sub_status) && (
                                    <>
                                        <SubHead>Cambiar plan al siguiente periodo</SubHead>
                                        {drawerData.subscription?.scheduled_plan_slug ? (
                                            <InlineAlert
                                                tone="info"
                                                title={<>Cambio programado a <strong>{drawerData.subscription.scheduled_plan_slug}</strong></>}
                                                action={
                                                    <Button variant="danger-tinted" size="sm" leadingIcon="x" disabled={busy} onClick={() => cancelScheduledChange(selectedBiz.id)}>
                                                        Cancelar cambio
                                                    </Button>
                                                }
                                            />
                                        ) : (
                                            <div className="adm-plans">
                                                {plans.filter((p) => p.slug !== selectedBiz.plan_code).map((plan) =>
                                                    planButton(plan, () => requestScheduleChange(selectedBiz.id, selectedBiz.name, plan)))}
                                            </div>
                                        )}
                                    </>
                                )}

                                {selectedBiz.sub_status && (
                                    <>
                                        <SubHead>Acceso y plan</SubHead>
                                        <div className="adm-actions">
                                            {selectedBiz.sub_status === 'suspended' ? (
                                                <Button variant="secondary" leadingIcon="play" disabled={busy} onClick={() => requestUnsuspend(selectedBiz.id, selectedBiz.name)}>
                                                    Reactivar negocio
                                                </Button>
                                            ) : (
                                                <Button variant="danger-tinted" leadingIcon="pause" disabled={busy} onClick={() => requestSuspend(selectedBiz.id, selectedBiz.name)}>
                                                    Suspender acceso
                                                </Button>
                                            )}
                                            <Button variant="danger-tinted" leadingIcon="ban" disabled={busy} onClick={() => requestUnassignPlan(selectedBiz.id, selectedBiz.name)}>
                                                Desasignar plan actual
                                            </Button>
                                        </div>
                                    </>
                                )}

                                <SubHead danger>Zona de peligro</SubHead>
                                <div className="adm-actions">
                                    {selectedBiz.deleted_at ? (
                                        <Button variant="success" leadingIcon="refresh" disabled={busy} onClick={() => requestRestoreBusiness(selectedBiz.id, selectedBiz.name)}>
                                            Restaurar negocio
                                        </Button>
                                    ) : (
                                        <Button variant="danger" leadingIcon="trash" disabled={busy} onClick={() => requestDeleteBusiness(selectedBiz.id, selectedBiz.name)}>
                                            Eliminar negocio
                                        </Button>
                                    )}
                                </div>
                            </>
                        )}
                    </div>
                )}
            </Drawer>

            {/* Confirmación de acciones (plan, trial, suspensión, restauración) */}
            <Modal
                open={!!actionModal && actionModal.type !== 'delete'}
                onClose={closeActionModal}
                size="md"
                title={actionModal ? (
                    actionModal.type === 'restore' ? 'Restaurar negocio'
                        : actionModal.confirmLabel || (actionModal.type === 'assign' ? `Asignar ${actionModal.planName}` : 'Desasignar plan')
                ) : undefined}
                description={actionModal?.businessName}
                footer={actionModal && (
                    <>
                        <Button variant="secondary" size="lg" onClick={closeActionModal}>Cancelar</Button>
                        <Button
                            variant={dangerType ? 'danger' : actionModal.type === 'restore' ? 'success' : 'primary'}
                            size="lg"
                            onClick={executeAction}
                            disabled={actionModal.requiresNote && !actionNote.trim()}
                        >
                            {actionModal.type === 'restore' ? 'Restaurar'
                                : actionModal.confirmLabel || (actionModal.type === 'assign' ? `Sí, asignar ${actionModal.planName}` : 'Sí, desasignar')}
                        </Button>
                    </>
                )}
            >
                {actionModal && (
                    <div className="stack">
                        <InlineAlert tone={dangerType ? 'danger' : actionModal.type === 'restore' ? 'success' : 'warning'}>
                            {actionModal.warning}
                        </InlineAlert>
                        <FormField
                            label="Nota"
                            optional={!actionModal.requiresNote}
                            htmlFor="adm-note"
                            hint={actionModal.requiresNote ? 'Obligatoria: queda en el historial del negocio.' : undefined}
                        >
                            <Textarea
                                id="adm-note"
                                placeholder={actionModal.type === 'restore' ? 'Razón de la restauración' : 'Razón del cambio'}
                                value={actionNote}
                                onChange={(e) => setActionNote(e.target.value)}
                                rows={2}
                            />
                        </FormField>
                    </div>
                )}
            </Modal>

            {/* Eliminar negocio — doble confirmación */}
            <Modal
                open={!!actionModal && actionModal.type === 'delete'}
                onClose={closeActionModal}
                size="md"
                title="Eliminar negocio"
                description={actionModal?.businessName}
                footer={actionModal && (
                    <>
                        <Button variant="secondary" size="lg" onClick={closeActionModal}>Cancelar</Button>
                        <Button
                            variant="danger"
                            size="lg"
                            onClick={executeAction}
                            disabled={!actionNote.trim() || deleteConfirmName !== actionModal.businessName}
                        >
                            Eliminar definitivamente
                        </Button>
                    </>
                )}
            >
                {actionModal && actionModal.type === 'delete' && (
                    <div className="stack">
                        <InlineAlert tone="danger" title="Impacto">
                            <ul className="adm-impact">
                                <li>Se desactivará{(actionModal.membersCount || 0) === 1 ? '' : 'n'} <strong>{actionModal.membersCount || 0} usuario{(actionModal.membersCount || 0) === 1 ? '' : 's'}</strong></li>
                                <li>Se cancelará la suscripción</li>
                                <li>Se bloqueará el acceso al sistema</li>
                            </ul>
                        </InlineAlert>
                        <p className="adm-warning-text">{actionModal.warning}</p>
                        <FormField label="Motivo de eliminación" htmlFor="adm-delete-note" hint="Obligatorio.">
                            <Textarea
                                id="adm-delete-note"
                                placeholder="¿Por qué se elimina este negocio?"
                                value={actionNote}
                                onChange={(e) => setActionNote(e.target.value)}
                                rows={2}
                            />
                        </FormField>
                        <FormField label={<>Escribe <strong>{actionModal.businessName}</strong> para confirmar</>} htmlFor="adm-delete-name">
                            <Input
                                id="adm-delete-name"
                                placeholder={actionModal.businessName}
                                value={deleteConfirmName}
                                onChange={(e) => setDeleteConfirmName(e.target.value)}
                                autoComplete="off"
                                spellCheck={false}
                            />
                        </FormField>
                    </div>
                )}
            </Modal>
        </Page>
    )
}
