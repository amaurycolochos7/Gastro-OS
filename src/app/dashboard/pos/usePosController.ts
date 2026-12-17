'use client'

// Estado y acciones del punto de venta. La pantalla (CatalogPanel, TicketPanel, AccountsPanel y
// los diálogos) solo dibuja lo que hay aquí; las reglas de cobro y envío no cambian.
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { normalizeSearch } from '@/components/ui/Field'
import { useToast } from '@/components/ui/Toast'
import { createClient } from '@/lib/supabase/client'
import type { Product, Category, CashRegister, PaymentMethod, ProductExtra } from '@/lib/types'
import { checkLimit, type LimitResult } from '@/lib/limits'
import type { VoiceOrderResult } from './VoiceOrder'
import { normalizePhone, formatPhone } from '@/lib/whatsapp/phone'
import { printOrderTicket, setPrintingEnabled } from '@/lib/print/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { applyOpLocal, describeOp, type PosOp, type ItemRow, type PaymentRow, retotal } from '@/lib/offline/pos-ops'
import { arrivedAt, balanceOf, cents, money, nextCallNumber, whoOf } from '@/lib/pos/queue'
import { hasPermission } from '@/lib/permissions'
import { enqueue, onSynced, onSyncFailed, pendingOps, waitOrderSynced } from '@/lib/offline/outbox'
import { isOnline, markOffline, onOnlineChange, withTimeout } from '@/lib/offline/net'
import { newId } from '@/lib/offline/store'
import { effectiveRegister, refreshSummarySnapshot } from '@/lib/offline/cash-local'
import { baseKey, loadCached, saveCached, nextLocalFolio, syncCustomers, rememberCustomerLocal } from '@/lib/offline/pos-cache'
import { fetchPosBase } from '@/lib/offline/pos-base'
import { useWaUpdateChime } from './WaOrderInbox'
import { useOpenOrders, ORDER_COLUMNS } from './useOpenOrders'
import { useCustomer } from './useCustomer'
import {
    unitPrice, composeNotes, sameExtras, round2, orderEditPatch, baseOf, linesFromOrder, diffLines, hasChanges, toLocalOrder,
    type BaseData, type CompletedOrder, type ItemExtra, type OpenOrder, type OrderItem, type ServiceType, type ServerOrder,
} from './model'

/** La orden que se está armando, tal como se guarda en el equipo. */
type Draft = {
    items: OrderItem[]; name: string; phone: string; service: ServiceType; address: string; reference: string; payWith: string
    discountType: 'percent' | 'fixed'; discountValue: string; discountReason: string
}
type Editing = { id: string; label: string; original: OrderItem[]; external: OpenOrder | null }

export function usePosController() {
    const supabase = createClient()
    // Negocio y usuario ya vienen del layout (servidor): sin getUser + membresía desde el navegador.
    const { businessId: ctxBusinessId, userId: ctxUserId, role: ctxRole, branchId, branches, branchCount, dineInEnabled, permissionOverrides } = useBusiness()
    const canCancel = !!ctxRole && hasPermission(ctxRole, 'order:cancel', permissionOverrides)
    const canDiscount = !!ctxRole && hasPermission(ctxRole, 'order:discount', permissionOverrides)
    const canRefund = !!ctxRole && hasPermission(ctxRole, 'payment:refund', permissionOverrides)
    const canChangeStatus = !!ctxRole && hasPermission(ctxRole, 'order:change_status', permissionOverrides)
    // Servicio con el que arranca cada venta: sin «Aquí» (p. ej. Burger Club) es Para llevar.
    const defaultServiceType: ServiceType = dineInEnabled ? 'dine_in' : 'takeaway'
    // Las ventas, la caja y las cuentas abiertas son de la sucursal activa; la carta y los clientes, del negocio.
    const branch = branches.find((b) => b.id === branchId)
    const branchPrints = branch ? branch.print_enabled : true
    // El WhatsApp es UNO por negocio: todas las sucursales reciben y mandan por el mismo número.
    const branchKey = branchId ?? 'sin-sucursal'

    // Core data
    const [extras, setExtras] = useState<ProductExtra[]>([])
    const [categories, setCategories] = useState<Category[]>([])
    const [products, setProducts] = useState<Product[]>([])
    const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
    const [cashRegister, setCashRegister] = useState<CashRegister | null>(null)
    const [loading, setLoading] = useState(true)
    const [businessId, setBusinessId] = useState<string>(ctxBusinessId ?? '')
    const [operationMode, setOperationMode] = useState<'restaurant' | 'counter'>('restaurant')
    const [kitchenEnabled, setKitchenEnabled] = useState(true)
    // Sin monitor de cocina quien vende también prepara y entrega.
    const canPrepare = !kitchenEnabled || canChangeStatus
    const [businessName, setBusinessName] = useState('')
    // Impresión por el agente (pantalla Impresión). Sin agente: window.print() como antes.
    const [printAgentConfigured, setPrintAgentConfigured] = useState(false)
    // Interruptor "Imprimir: Sí/No" (ventas lo apaga/prende; al apagar se cancela lo que esperaba)
    const [printEnabled, setPrintEnabled] = useState(true)
    const [togglingPrint, setTogglingPrint] = useState(false)
    // Nunca se imprime solo: tras cobrar una cuenta abierta se pregunta "¿Imprimir ticket?".
    const [printPrompt, setPrintPrompt] = useState<{ order: OpenOrder; cash?: { received?: number; change?: number } } | null>(null)
    /** false durante los primeros 0.9 s de "¿Imprimir ticket?": el toque que cobró no puede imprimir. */
    const [printArmed, setPrintArmed] = useState(true)

    // Orden que se está armando (al modificar un pedido: todos sus renglones)
    const [orderItems, setOrderItems] = useState<OrderItem[]>([])
    const [editing, setEditing] = useState<Editing | null>(null)
    const stashRef = useRef<Draft | null>(null)
    const editIdRef = useRef('')
    const busyRef = useRef(false)
    const [confirmEdit, setConfirmEdit] = useState<'pay' | 'done' | null>(null)
    const [returned, setReturned] = useState<{ amount: number; method: PaymentMethod } | null>(null)
    const [payTarget, setPayTarget] = useState<{ type: 'draft' } | { type: 'order'; id: string } | null>(null)
    const customer = useCustomer({ supabase, businessId, editing: false })
    const {
        tableNumber, setTableNumber, customerPhone, setCustomerPhone, deliveryAddress, setDeliveryAddress,
        deliveryReference, setDeliveryReference, payWith, setPayWith, clearSuggestions, resetDeliveryFields,
    } = customer
    const [showVoice, setShowVoice] = useState(false)
    const [waMenuOrder, setWaMenuOrder] = useState<OpenOrder | null>(null)

    // Cobro
    const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
    const [processing, setProcessing] = useState(false)
    const [serviceType, setServiceType] = useState<ServiceType>(defaultServiceType)
    const [discountType, setDiscountType] = useState<'percent' | 'fixed'>('percent')
    const [discountValue, setDiscountValue] = useState('')
    const [discountReason, setDiscountReason] = useState('')
    const [showDiscountSection, setShowDiscountSection] = useState(false)
    const [showConfirmation, setShowConfirmation] = useState(false)
    const [completedOrder, setCompletedOrder] = useState<CompletedOrder | null>(null)
    // Customize product modal
    const [showCustomizeModal, setShowCustomizeModal] = useState(false)
    const [customizingProduct, setCustomizingProduct] = useState<Product | null>(null)
    const [customQuantity, setCustomQuantity] = useState(1)
    const [customNotes, setCustomNotes] = useState('')

    // Cancel order
    const [cancellingOrder, setCancellingOrder] = useState<OpenOrder | null>(null)
    const [cancelReason, setCancelReason] = useState('')

    // Reprint from sidebar
    const [reprintOrder, setReprintOrder] = useState<{
        folio: string; date: string; serviceType: 'dine_in' | 'takeaway' | 'delivery';
        items: { name: string; quantity: number; price: number; notes?: string; category?: string | null }[];
        subtotal: number; discountAmount: number; discountReason?: string; total: number;
        paymentMethod: 'cash' | 'card' | 'transfer';
        paidAmount: number;
        customerName?: string | null; customerPhone?: string | null;
        deliveryAddress?: string | null; deliveryReference?: string | null; payWith?: number | null;
    } | null>(null)

    // Vista del área de trabajo (tablet y escritorio): vender o revisar cuentas
    const [view, setView] = useState<'sell' | 'accounts'>('sell')
    const [mobileTab, setMobileTab] = useState<'catalog' | 'builder'>('catalog')

    // Sin internet: el POS trabaja con lo guardado en el dispositivo y sube los cambios al volver.
    const [online, setOnline] = useState(true)
    const [noOfflineData, setNoOfflineData] = useState(false)
    const [sentId, setSentId] = useState<string | null>(null)
    // Se puede imprimir: con internet y con la impresión encendida.
    const canPrint = online && printEnabled
    const [limitInfo, setLimitInfo] = useState<LimitResult | null>(null)
    const [showLimitModal, setShowLimitModal] = useState(false)

    const toastApi = useToast()
    const { confirm } = useDialog()
    const showToast = (message: string, type: 'success' | 'error' = 'success') => {
        if (type === 'error') toastApi.error(message)
        else toastApi.success(message)
    }

    // Mientras se cobra o se decide si imprimir, la lista de cuentas NO se mueve.
    const busyDialog = !!payTarget || !!printPrompt || showConfirmation
    const { openOrders, setOpenOrders, loadingOpenOrders, loadOpenOrders, realtimeStatus, markWaSeen } = useOpenOrders({
        supabase, businessId, branchId, branchKey, busy: busyDialog,
    })
    // Tiempos y colores de las tarjetas: se refrescan cada minuto.
    const [slaTick, setSlaTick] = useState(0)
    useEffect(() => {
        const t = setInterval(() => setSlaTick((n) => n + 1), 60_000)
        return () => clearInterval(t)
    }, [])

    // ── Computed values ──

    const subtotal = orderItems.reduce(
        (sum, item) => sum + unitPrice(item) * item.quantity, 0
    )

    // Al modificar un pedido manda su propio descuento (el porcentaje se recalcula).
    const edited = editing ? openOrders.find((o) => o.id === editing.id) ?? editing.external : null
    const typed = parseFloat(discountValue) || 0
    const discountAmount = edited
        ? retotal(edited, [{ name_snapshot: '', quantity: 1, price_snapshot: subtotal }]).discount
        : typed <= 0 ? 0 : discountType === 'percent' ? Math.min(subtotal, round2(subtotal * (typed / 100))) : Math.min(subtotal, typed)

    const total = round2(subtotal - discountAmount)
    const itemCount = orderItems.reduce((sum, item) => sum + item.quantity, 0)
    const extrasByCategory = useMemo(() => {
        const m = new Map<string, ProductExtra[]>()
        for (const e of extras) m.set(e.category_id, [...(m.get(e.category_id) || []), e])
        return m
    }, [extras])
    const extrasFor = (p: Product): ProductExtra[] => (p.category_id ? extrasByCategory.get(p.category_id) : undefined) || []

    // Catálogo: búsqueda (sin acentos, por nombre o categoría) sobre todos los productos;
    // sin búsqueda, la categoría elegida o todos.
    const [productSearch, setProductSearch] = useState('')
    const searchRef = useRef<HTMLInputElement>(null)
    const searchTerm = normalizeSearch(productSearch)
    const categoryName = useMemo(() => {
        const m = new Map<string, string>()
        for (const c of categories) m.set(c.id, normalizeSearch(c.name))
        return m
    }, [categories])
    // Categoría (nombre real) de cada producto: el ticket la antepone si el nombre no la dice.
    const ticketCategory = useMemo(() => {
        const byCat = new Map<string, string>()
        for (const c of categories) byCat.set(c.id, c.name)
        const byProduct = new Map<string, string>()
        for (const p of products) if (p.category_id && byCat.has(p.category_id)) byProduct.set(p.id, byCat.get(p.category_id) as string)
        return (productId?: string | null) => (productId ? byProduct.get(productId) ?? null : null)
    }, [categories, products])
    // Lo desactivado (agotado) no se ofrece; `products` completo sirve para lo ya pedido.
    const sellable = products.filter(p => p.active !== false)
    const filteredProducts = searchTerm
        ? sellable.filter(p => normalizeSearch(p.name).includes(searchTerm) || (p.category_id ? (categoryName.get(p.category_id) || '').includes(searchTerm) : false))
        : selectedCategory
            ? sellable.filter(p => p.category_id === selectedCategory) : sellable
    const qtyInOrder = useMemo(() => {
        const m = new Map<string, number>()
        for (const it of orderItems) m.set(it.product.id, (m.get(it.product.id) || 0) + it.quantity)
        return m
    }, [orderItems])

    // ── Data loading ──

    /** Id del usuario: del contexto (instantáneo); solo si faltara, se pregunta a Auth. */
    const getUserId = useCallback(async (): Promise<string | null> => {
        if (ctxUserId) return ctxUserId
        const { data: { user } } = await supabase.auth.getUser()
        return user?.id ?? null
    }, [ctxUserId, supabase])

    const loadData = useCallback(async (silent = false) => {
        if (!silent) setLoading(true)
        let bizId = ctxBusinessId
        const uid = await getUserId()
        if (!uid) { setLoading(false); return }
        if (!bizId) {
            const { data: membership } = await supabase
                .from('business_memberships').select('business_id')
                .eq('user_id', uid).single()
            if (!membership) { setLoading(false); return }
            bizId = membership.business_id as string
        }
        setBusinessId(bizId)
        const apply = (d: BaseData) => {
            if (d.business) {
                setOperationMode((d.business.operation_mode as 'restaurant' | 'counter') || 'restaurant')
                setKitchenEnabled(d.business.kitchen_enabled ?? true)
                setBusinessName(d.business.name || '')
            }
            // Una sucursal sin impresión nunca imprime (aunque el negocio tenga impresora).
            setPrintAgentConfigured(d.agent && branchPrints)
            setPrintEnabled(d.printEnabled !== false && branchPrints)
            setCashRegister(d.register)
            setCategories(d.cats || [])
            setProducts(d.prods || [])
            setExtras(d.extras || [])
            // Lo agotado (desactivado) sale también del pedido a medias; lo ya guardado en un pedido se queda.
            if (d.prods?.length) {
                const ids = new Set(d.prods.filter((p) => p.active !== false).map((p) => p.id))
                setOrderItems((prev) => {
                    const gone = prev.filter((i) => !i.sent && !ids.has(i.product.id))
                    if (!gone.length) return prev
                    setTimeout(() => toastApi.warning(`Ya no está disponible: ${gone.map((i) => i.product.name).join(', ')}. Se quitó de la orden.`), 0)
                    return prev.filter((i) => gone.indexOf(i) < 0)
                })
            }
        }
        let fresh: BaseData | null = null
        if (isOnline()) {
            // Misma consulta que usa la preparación sin internet (lib/offline/pos-base.ts).
            const r = await fetchPosBase(supabase, { bizId, branchId, uid })
            if (r.data) fresh = r.data
            else if (r.transient) markOffline()
        }
        // Turno abierto o cerrado en este dispositivo y aún sin subir (caja sin internet)
        const withRegister = async (d: BaseData): Promise<BaseData> => ({ ...d, register: effectiveRegister(await pendingOps(bizId), d.register, uid, branchId) })
        if (fresh) {
            apply(await withRegister(fresh))
            setNoOfflineData(false)
            void saveCached(baseKey(`${bizId}:${branchKey}`, uid), fresh)
            // Clientes frecuentes al dispositivo (para encontrarlos sin internet)
            void syncCustomers(supabase, bizId)
        } else {
            const cached = await loadCached<BaseData>(baseKey(`${bizId}:${branchKey}`, uid))
            if (cached) { apply(await withRegister({ ...cached, agent: false })); setNoOfflineData(false) }
            else setNoOfflineData(true)
        }
        setLoading(false)
    }, [supabase, ctxBusinessId, getUserId, branchId, branchKey, branchPrints, toastApi])

    /** Límite de órdenes del plan: se revisa con el último dato guardado (se refresca por detrás, sin esperar). */
    const limitRef = useRef<LimitResult | null>(null)
    const refreshLimit = useCallback(() => {
        if (!businessId || !isOnline()) return
        withTimeout(checkLimit(supabase, businessId, 'orders_day'), 8000).then(r => { limitRef.current = r }).catch(() => undefined)
    }, [businessId, supabase])
    const limitAllows = async (): Promise<boolean> => {
        const r = limitRef.current
        if (r && !r.allowed) { setLimitInfo(r); setShowLimitModal(true); return false }
        return true
    }
    useEffect(() => { refreshLimit() }, [refreshLimit])

    useEffect(() => { loadData() }, [loadData])

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- estado inicial de la conexión
        setOnline(isOnline())
        return onOnlineChange((on) => {
            setOnline(on)
            if (on) { void loadData(true); void loadOpenOrders() }
        })
    }, [loadData, loadOpenOrders])

    const registerIdRef = useRef<string | null>(null)
    useEffect(() => { registerIdRef.current = cashRegister?.id ?? null }, [cashRegister?.id])
    useEffect(() => onSynced(({ folios }) => {
        void loadOpenOrders()
        refreshLimit()
        // Foto del resumen de caja al día: sirve para estimar el corte si luego se va el internet
        if (registerIdRef.current) void refreshSummarySnapshot(supabase, registerIdRef.current, true)
        // La venta completada muestra el folio real en cuanto se sube
        setCompletedOrder(c => (c && folios[c.orderId] ? { ...c, folio: folios[c.orderId] } : c))
    }), [loadOpenOrders, refreshLimit, supabase])

    // Al abrir el POS con internet y un turno abierto, se renueva esa foto.
    useEffect(() => {
        if (cashRegister?.id && online) void refreshSummarySnapshot(supabase, cashRegister.id)
    }, [cashRegister?.id, online, supabase])

    useEffect(() => onSyncFailed(({ op, error }) => {
        toastApi.error(`No se pudo guardar «${describeOp(op)}»: ${error}`)
        void loadOpenOrders()
    }), [loadOpenOrders, toastApi])

    // Órdenes que el cliente actualizó por WhatsApp: suenan una vez y se pintan de otro color.
    useWaUpdateChime(openOrders, o => showToast(`La orden ${o.table_number || o.folio} se actualizó por WhatsApp`))
    // Puntos para recoger abiertos hoy (para avisar al cliente de WhatsApp en cuál pasar)
    const [pickupPoints, setPickupPoints] = useState<{ id: string; name: string; description: string }[]>([])
    const [pickupOrder, setPickupOrder] = useState<OpenOrder | null>(null)
    const [pickupSending, setPickupSending] = useState<string | null>(null)
    useEffect(() => {
        if (!businessId) return
        const load = () => fetch('/api/whatsapp/pickup', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
            .then(d => { if (d && Array.isArray(d.points)) setPickupPoints(d.points) }).catch(() => undefined)
        void load()
        const onVisible = () => { if (!document.hidden) void load() }
        document.addEventListener('visibilitychange', onVisible)
        return () => document.removeEventListener('visibilitychange', onVisible)
    }, [businessId])
    const sendPickup = async (order: OpenOrder, pointId: string) => {
        setPickupSending(pointId)
        try {
            const r = await fetch('/api/whatsapp/orders/pickup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: order.id, pointId }) })
            const d = await r.json().catch(() => ({}))
            if (d.ok) { showToast(`Le avisaste que recoge en ${d.point}`); setPickupOrder(null); void loadOpenOrders() }
            else showToast(d.error || 'No se pudo avisar. Intenta de nuevo.', 'error')
        } catch {
            showToast('Sin conexión: no se pudo avisar', 'error')
        }
        setPickupSending(null)
    }
    useEffect(() => {
        if (printArmed) return
        const t = setTimeout(() => setPrintArmed(true), 900)
        return () => clearTimeout(t)
    }, [printArmed])
    const [customExtraIds, setCustomExtraIds] = useState<string[]>([])
    const openCustomizeModal = useCallback((product: Product) => {
        setCustomizingProduct(product)
        setCustomQuantity(1)
        setCustomNotes('')
        setCustomExtraIds([])
        setShowCustomizeModal(true)
    }, [])

    const confirmAddProduct = () => {
        if (!customizingProduct) return
        const chosen = extrasFor(customizingProduct).filter(e => customExtraIds.includes(e.id))
            .map(e => ({ id: e.id, name: e.name, price: e.price }))
        const newItem: OrderItem = {
            lineId: newId(), product: customizingProduct, quantity: customQuantity,
            notes: customNotes.trim() || undefined,
            extras: chosen.length ? chosen : undefined,
        }
        setOrderItems(prev => {
            if (!newItem.notes && !newItem.extras) {
                const existing = prev.find(i => i.product.id === customizingProduct.id && !i.notes && sameExtras(i.extras, undefined))
                if (existing) {
                    return prev.map(i => i === existing
                        ? { ...i, quantity: i.quantity + customQuantity } : i)
                }
            }
            return [...prev, newItem]
        })
        setShowCustomizeModal(false)
    }

    /**
     * Agregar al primer toque (sin notas): misma regla que confirmAddProduct —
     * suma a la línea existente sin notas o crea una nueva con cantidad 1.
     * Ignora el doble disparo de un mismo toque (< 120 ms) para no duplicar.
     */
    const lastQuickAdd = useRef<{ id: string; t: number }>({ id: '', t: 0 })
    const quickAddProduct = useCallback((product: Product) => {
        const now = Date.now()
        if (lastQuickAdd.current.id === product.id && now - lastQuickAdd.current.t < 120) return
        lastQuickAdd.current = { id: product.id, t: now }
        setOrderItems(prev => {
            const existing = prev.find(i => i.product.id === product.id && !i.notes && sameExtras(i.extras, undefined))
            if (existing) return prev.map(i => i === existing ? { ...i, quantity: i.quantity + 1 } : i)
            return [...prev, { lineId: newId(), product, quantity: 1 }]
        })
    }, [])

    // ── Atajos de teclado (documentados en docs/apple-design-system/11-PRUEBAS-FUNCIONALES.md) ──
    // `/` o Ctrl/⌘+K: buscar producto · F2: abrir el cobro de la orden nueva (no confirma nada).
    // No se activan mientras se escribe en un campo ni con un diálogo abierto.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement | null
            const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
            const overlayOpen = !!document.querySelector('.ui-overlay, .modal-overlay, .menu-modal-overlay')
            if (overlayOpen) return
            if (!typing && (e.key === '/' || ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')))) {
                e.preventDefault()
                setMobileTab('catalog')
                searchRef.current?.focus()
                return
            }
            if (e.key === 'F2' && !typing && !editing && orderItems.length > 0 && !payTarget) {
                e.preventDefault()
                setPayTarget({ type: 'draft' })
            }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [editing, orderItems.length, payTarget])

    const updateQuantity = (lineId: string, delta: number) => {
        setOrderItems(prev => prev
            .map(item => item.lineId === lineId ? { ...item, quantity: item.quantity + delta } : item)
            .filter(item => item.quantity > 0))
    }

    // ── Edición de una línea (hoja inferior en teléfono) ──
    // Solo líneas nuevas (aún sin enviar). Cada línea conserva su identidad: cambiar las notas de una
    // no toca a las demás aunque sean del mismo producto.
    const [lineEdit, setLineEdit] = useState<{ lineId: string; quantity: number; notes: string; extraIds: string[] } | null>(null)
    const lineBeingEdited = lineEdit ? orderItems.find(i => i.lineId === lineEdit.lineId) ?? null : null

    const openLineEditor = (item: OrderItem) => setLineEdit({ lineId: item.lineId, quantity: item.quantity, notes: item.notes ?? '', extraIds: (item.extras || []).map(e => e.id) })

    const saveLineEdit = () => {
        if (!lineEdit) return
        const notes = lineEdit.notes.trim()
        setOrderItems(prev => prev.map(i => {
            if (i.lineId !== lineEdit.lineId) return i
            // Extras elegidos: del catálogo vigente o, si ya no está, el que la línea ya traía
            const chosen: ItemExtra[] = lineEdit.extraIds.flatMap(id => {
                const cur = extrasFor(i.product).find(e => e.id === id)
                if (cur) return [{ id: cur.id, name: cur.name, price: cur.price }]
                const old = (i.extras || []).find(e => e.id === id)
                return old ? [old] : []
            })
            return { ...i, quantity: Math.max(1, lineEdit.quantity), notes: notes || undefined, extras: chosen.length ? chosen : undefined }
        }))
        setLineEdit(null)
    }

    /** Saca UNA unidad a su propia línea (mismo producto, mismas notas) para poder modificarla sola. */
    const splitLineEdit = () => {
        if (!lineEdit || !lineBeingEdited || lineBeingEdited.quantity < 2) return
        const created: OrderItem = { lineId: newId(), product: lineBeingEdited.product, quantity: 1, notes: lineBeingEdited.notes, extras: lineBeingEdited.extras }
        setOrderItems(prev => {
            const at = prev.findIndex(i => i.lineId === lineEdit.lineId)
            if (at < 0) return prev
            const next = prev.slice()
            next[at] = { ...prev[at], quantity: prev[at].quantity - 1 }
            next.splice(at + 1, 0, created)
            return next
        })
        setLineEdit({ lineId: created.lineId, quantity: 1, notes: created.notes ?? '', extraIds: (created.extras || []).map(e => e.id) })
    }

    const removeLineEdit = () => {
        if (!lineEdit) return
        setOrderItems(prev => prev.filter(i => i.lineId !== lineEdit.lineId))
        setLineEdit(null)
    }

    const formatNotesForDB = (item: OrderItem): string | undefined => composeNotes(item)

    /**
     * Datos del cliente para una orden nueva. El teléfono es opcional: vacío → null (sin avisos).
     * Si escribieron algo que no son 10 dígitos, se avisa en vez de guardarlo mal.
     */
    const customerFields = (): {
        customer_name: string | null; customer_phone: string | null
        delivery_address: string | null; delivery_reference: string | null; pay_with: number | null
    } | null => {
        const typed = customerPhone.trim()
        const phone = typed ? normalizePhone(typed) : null
        if (typed && !phone) {
            showToast('El teléfono debe tener 10 dígitos (o déjalo vacío)', 'error')
            return null
        }
        // A domicilio: con cuánto paga (el repartidor lleva el cambio). Opcional.
        // Para llevar no aplica: el cliente paga al recoger.
        const isDelivery = serviceType === 'delivery'
        const payTyped = isDelivery ? payWith.trim() : ''
        const pay = payTyped ? Number(payTyped.replace(/[$,\s]/g, '')) : null
        if (payTyped && (pay === null || !Number.isFinite(pay) || pay < 0)) {
            showToast('"Paga con" debe ser una cantidad (o déjalo vacío)', 'error')
            return null
        }
        // "Mesa / nombre" sirve para las dos cosas: "Mesa 4" o "12" no es un nombre para saludar.
        const label = tableNumber.trim()
        const isTable = /^(mesa\s*)?#?\d+$/i.test(label)
        return {
            customer_name: label && !isTable ? label : null,
            customer_phone: phone,
            delivery_address: isDelivery ? deliveryAddress.trim() || null : null,
            delivery_reference: isDelivery ? deliveryReference.trim() || null : null,
            pay_with: isDelivery && pay ? Math.round(pay * 100) / 100 : null,
        }
    }

    // ── Guardar un cambio: la pantalla responde AL INSTANTE (se ve ya en Abiertas) y el cambio se
    //    sube por detrás, con o sin internet. Si el servidor lo rechaza, sale un aviso de error. ──
    const commit = async (op: PosOp): Promise<{ ok: boolean; folio?: string; queued?: boolean }> => {
        let queued = op
        // Folio provisional (el real lo pone el servidor al subirla): "…" con internet, SIN-RED-n sin él.
        if (op.kind === 'create' && !op.localFolio) queued = { ...op, localFolio: isOnline() ? '…' : await nextLocalFolio(businessId) }
        await enqueue(queued, businessId)
        setOpenOrders(prev => applyOpLocal(prev, queued))
        return { ok: true, queued: true, folio: queued.kind === 'create' ? queued.localFolio : undefined }
    }


    // ── Impresión por el agente ──
    // Con agente: el ticket sale en la impresora del negocio aunque se cobre desde el celular.
    // Sin agente (o si la API dice que no hay): `fallback` (window.print del navegador, como antes).
    const printGuardRef = useRef<{ busy: boolean; at: number }>({ busy: false, at: 0 })
    const sendTicketToPrinter = async (
        orderId: string,
        cash?: { received?: number; change?: number },
        fallback?: () => void,
    ) => {
        if (!isOnline()) { showToast('Sin internet no hay impresión', 'error'); return }
        if (!printEnabled) { showToast('La impresión está apagada (Imprimir: No)', 'error'); return }
        // Anti toques repetidos: un iPad lento acumula toques y los entrega juntos. Solo se manda UN
        // ticket a la vez y se espera 5 s antes de aceptar otro.
        const guard = printGuardRef.current
        if (guard.busy || Date.now() - guard.at < 5000) { showToast('Ya se mandó un ticket a imprimir. Espera unos segundos.', 'error'); return }
        guard.busy = true; guard.at = Date.now()
        try {
            await sendTicketToPrinterNow(orderId, cash, fallback)
        } finally {
            guard.busy = false; guard.at = Date.now()
        }
    }
    const sendTicketToPrinterNow = async (
        orderId: string,
        cash?: { received?: number; change?: number },
        fallback?: () => void,
    ) => {
        // La orden recién creada se está subiendo (1–2 s): se espera antes de pedir el ticket
        if (!(await waitOrderSynced(orderId, 12_000))) { showToast('La orden aún se está subiendo: intenta en unos segundos', 'error'); return }
        const r = await printOrderTicket(orderId, { cash })
        if (r.mode === 'browser') { fallback?.(); return }
        showToast(r.message, r.mode === 'queued' && r.connected ? 'success' : 'error')
    }

    // ── "Ya salió" (pedidos a domicilio) ──
    // Marca la hora de salida; si el pedido tiene teléfono, el servidor le manda "va en camino" por WhatsApp.
    // ── Reenviar resumen por WhatsApp (p. ej. después de agregar productos a la cuenta) ──
    const [resendingId, setResendingId] = useState<string | null>(null)
    const handleResendSummary = async (order: OpenOrder, kind: 'summary' | 'ask_change' | 'ready' | 'ready_delivery' = 'summary') => {
        setWaMenuOrder(null)
        setResendingId(order.id)
        try {
            const r = await fetch('/api/whatsapp/resend', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: order.id, kind }),
            })
            const d = await r.json().catch(() => ({}))
            const sent = `Enviado a ${formatPhone(order.customer_phone)}`
            if (d.ok) { setSentId(order.id); setTimeout(() => setSentId(cur => (cur === order.id ? null : cur)), 3000) }
            showToast(d.ok ? sent : (d.error || 'No se pudo enviar'), d.ok ? 'success' : 'error')
        } catch {
            showToast('Sin conexión: no se pudo reenviar', 'error')
        }
        setResendingId(null)
    }

    const handleDispatch = async (order: OpenOrder) => {
        setProcessing(true)
        const r = await commit({ kind: 'dispatch', orderId: order.id, at: new Date().toISOString() })
        setProcessing(false)
        if (r.ok && !r.queued) loadOpenOrders()
    }

    // ── Pedido dictado: llena la orden nueva (se revisa y se envía con el flujo normal) ──
    const applyVoiceOrder = (r: VoiceOrderResult) => {
        setOrderItems(prev => [...prev, ...r.items.map(i => ({ lineId: newId(), product: i.product, quantity: i.quantity, notes: i.notes }))])
        setServiceType(r.serviceType === 'dine_in' && !dineInEnabled ? 'takeaway' : r.serviceType)
        if (r.label) setTableNumber(r.label)
        if (r.phone) setCustomerPhone(r.phone)
        clearSuggestions()
        setDeliveryAddress(r.address); setDeliveryReference(r.reference); setPayWith(r.payWith)
        setShowVoice(false)
        setMobileTab('builder')
    }

    // ── Número para llamar (el asignado por este equipo; la base respeta el que llega) ──
    const numberKey = `gos.call:${businessId}:${branchId}`
    const lastIssued = useCallback((): number => {
        try {
            const v = JSON.parse(localStorage.getItem(numberKey) || 'null') as { day: string; n: number } | null
            return v && v.day === new Date().toDateString() ? v.n : 0
        } catch { return 0 }
    }, [numberKey])
    const rememberNumber = useCallback((n: number) => {
        try { localStorage.setItem(numberKey, JSON.stringify({ day: new Date().toDateString(), n })) } catch { /* ignorar */ }
    }, [numberKey])
    useEffect(() => {
        if (!businessId || !branchId || !isOnline()) return
        const since = new Date(); since.setHours(0, 0, 0, 0)
        void supabase.from('orders').select('call_number').eq('business_id', businessId).eq('branch_id', branchId)
            .gte('created_at', since.toISOString()).not('call_number', 'is', null).order('call_number', { ascending: false }).limit(1)
            .then(({ data }) => { const n = data?.[0]?.call_number; if (n && n > lastIssued()) rememberNumber(n) })
        // Una vez por sucursal.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [businessId, branchId])

    // ── Borrador: la orden a medio capturar sobrevive a ir a Caja, abrir otro pedido, recargar o perder la red ──
    const snapshot = (): Draft => ({
        items: orderItems, name: tableNumber, phone: customerPhone, service: serviceType,
        address: deliveryAddress, reference: deliveryReference, payWith,
        discountType, discountValue, discountReason,
    })
    const restore = useCallback((d: Draft | null) => {
        setOrderItems(d?.items || [])
        setTableNumber(d?.name || '')
        setCustomerPhone(d?.phone || '')
        resetDeliveryFields()
        setDeliveryAddress(d?.address || '')
        setDeliveryReference(d?.reference || '')
        setPayWith(d?.payWith || '')
        setServiceType(d?.service || defaultServiceType)
        setDiscountType(d?.discountType || 'percent')
        setDiscountValue(d?.discountValue || '')
        setDiscountReason(d?.discountReason || '')
        setShowDiscountSection(false)
        // Los «set» no cambian de identidad.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [defaultServiceType])

    const draftKey = ctxUserId && businessId ? `gos.draft:${ctxUserId}:${businessId}:${branchKey}` : null
    const [restored, setRestored] = useState(false)
    useEffect(() => {
        if (restored || loading || !draftKey) return
        let saved: { draft: Draft; editing: Editing | null; stash: Draft | null } | null = null
        try { saved = JSON.parse(localStorage.getItem(draftKey) || 'null') } catch { /* sin borrador */ }
        if (saved) {
            const byId = new Map(products.filter((p) => p.active !== false).map((p) => [p.id, p] as const))
            const isEdit = !!saved.editing
            // Lo nuevo se cobra al precio vigente; lo ya guardado en un pedido conserva el suyo.
            const gone = isEdit ? [] : saved.draft.items.filter((i) => !byId.has(i.product.id))
            const items = saved.draft.items.filter((i) => gone.indexOf(i) < 0)
                .map((i) => (i.sent || isEdit ? i : { ...i, product: byId.get(i.product.id) || i.product }))
            restore({ ...saved.draft, items })
            if (gone.length) toastApi.warning(`Ya no está disponible: ${gone.map((i) => i.product.name).join(', ')}. Se quitó de la orden.`)
            setEditing(saved.editing)
            editIdRef.current = newId()
            stashRef.current = saved.stash
            if (items.length) setMobileTab('builder')
        }
        setRestored(true)
    }, [restored, loading, draftKey, products, restore, toastApi])
    useEffect(() => {
        if (!restored || !draftKey) return
        try {
            if (orderItems.length || tableNumber.trim() || customerPhone.trim() || editing) {
                localStorage.setItem(draftKey, JSON.stringify({ draft: snapshot(), editing, stash: stashRef.current }))
            } else localStorage.removeItem(draftKey)
        } catch { /* sin almacenamiento */ }
    })

    // ── Modificar un pedido guardado ──

    /** Abre un pedido con todos sus renglones editables. La orden nueva a medio capturar se aparta, no se pierde. */
    const startEdit = (order: OpenOrder, external = false) => {
        if (!editing) stashRef.current = orderItems.length || tableNumber.trim() || customerPhone.trim() ? snapshot() : null
        markWaSeen(order)
        const lines = linesFromOrder(order, products, extrasFor)
        setEditing({ id: order.id, label: whoOf(order), original: lines, external: external ? order : null })
        editIdRef.current = newId()
        setOrderItems(lines)
        setTableNumber(order.table_number || order.customer_name || '')
        setCustomerPhone(order.customer_phone ? formatPhone(order.customer_phone) : '')
        clearSuggestions()
        setServiceType((order.service_type as ServiceType) || 'dine_in')
        setDeliveryAddress(order.delivery_address || '')
        setDeliveryReference(order.delivery_reference || '')
        setPayWith(order.pay_with != null && Number(order.pay_with) > 0 ? String(Number(order.pay_with)) : '')
        setDiscountValue(''); setDiscountReason('')
        setConfirmEdit(null)
        setMobileTab('builder')
        setView('sell')
    }
    const cancelEditingOrder = () => {
        const back = stashRef.current
        stashRef.current = null
        setEditing(null)
        setConfirmEdit(null)
        restore(back)
        setMobileTab('catalog')
    }

    /** Modificar desde el historial (entregados del turno): la orden puede no estar en las abiertas. */
    const editById = async (id: string) => {
        const open = openOrders.find((o) => o.id === id)
        if (open) { startEdit(open); return }
        if (!isOnline()) { showToast('Sin internet solo se modifican los pedidos abiertos', 'error'); return }
        const { data, error } = await supabase.from('orders').select(ORDER_COLUMNS).eq('id', id).maybeSingle()
        if (error || !data) { showToast('No se pudo abrir ese pedido', 'error'); return }
        const order = toLocalOrder(data as unknown as ServerOrder)
        if (order.status === 'CANCELLED') { showToast('El pedido está cancelado', 'error'); return }
        startEdit(order, true)
    }

    const editingOrder = editing ? openOrders.find((o) => o.id === editing.id) ?? editing.external : null
    /** Otro equipo cambió los renglones mientras se editaba aquí. */
    const editStale = !!editing && !!editingOrder
        && editing.original.map((l) => `${l.sent!.id}:${l.sent!.quantity}`).sort().join() !== editingOrder.items.map((i) => `${i.id}:${i.quantity}`).sort().join()
    const diff = editing ? diffLines(editing.original, orderItems) : null
    const itemsChanged = !!diff && hasChanges(diff)
    const editDraft = editingOrder
        ? orderEditPatch(editingOrder, { label: tableNumber, phone: customerPhone, serviceType, address: deliveryAddress, reference: deliveryReference, payWith })
        : null
    const editingDetailsChanged = !!editDraft && Object.keys(editDraft.patch).length > 0
    const paidSoFar = editingOrder ? editingOrder.paid : 0
    /** Dinero que hay que regresar si se guarda así. */
    const toReturn = editing && itemsChanged ? Math.max(0, round2(paidSoFar - total)) : 0
    const toCharge = editing ? Math.max(0, round2(total - paidSoFar)) : total
    const prepared = !!editingOrder && ['READY', 'DELIVERED', 'CLOSED'].indexOf(editingOrder.status) >= 0
    /** Por qué no se puede guardar (en palabras del cajero), o null. */
    const editBlocked = !editing || !itemsChanged ? null
        : !orderItems.length ? 'El pedido quedaría vacío: usa «Cancelar pedido».'
            : prepared && diff!.remove.length > 0 && !canCancel ? 'Ya está preparado: para quitar algo pide a un administrador (o el permiso de cancelar en Ajustes).'
                : toReturn > 0 && !canRefund ? `Hay que devolver ${money(toReturn)} y no tienes permiso. Pide a un administrador (o el dueño puede permitírtelo en Ajustes).`
                    : toReturn > 0 && !cashRegister ? 'Abre tu turno de caja para devolver dinero.'
                        : null

    const rows = (lines: OrderItem[], orderId: string): ItemRow[] => lines.map((item) => ({
        id: newId(), order_id: orderId, business_id: businessId,
        product_id: item.product.id.indexOf('gone-') === 0 ? null : item.product.id, name_snapshot: item.product.name,
        price_snapshot: unitPrice(item), quantity: item.quantity,
        notes: formatNotesForDB(item) || null,
    }))

    /** Guarda el cambio. Devuelve true si quedó guardado. */
    const saveEdit = async (reason: string | null, refundMethod: PaymentMethod | null): Promise<boolean> => {
        if (!editing || !editingOrder || busyRef.current) return false
        if (editDraft?.error) { showToast(editDraft.error, 'error'); return false }
        if (editBlocked) { showToast(editBlocked, 'error'); return false }
        if (editStale) { showToast('Otro equipo cambió este pedido. Vuelve a cargarlo.', 'error'); return false }
        busyRef.current = true
        setProcessing(true)
        try {
            const order = editingOrder
            if (editingDetailsChanged && editDraft) {
                await commit({ kind: 'details', orderId: order.id, patch: editDraft.patch, base: baseOf(order, editDraft.patch) })
            }
            if (itemsChanged && diff) {
                const base: Record<string, number> = {}
                for (const l of editing.original) base[l.sent!.id] = l.sent!.quantity
                await commit({
                    kind: 'edit', orderId: order.id, at: new Date().toISOString(),
                    edit: {
                        // El mismo id mientras sea el mismo intento: repetir no duplica.
                        id: editIdRef.current, order_id: order.id, base,
                        add: rows(diff.add, order.id),
                        remove: diff.remove.map(({ item_id, quantity }) => ({ item_id, quantity })),
                        notes: diff.notes.map(({ item_id, notes }) => ({ item_id, notes })),
                        refunds: toReturn > 0 && refundMethod && cashRegister
                            ? [{ id: newId(), method: refundMethod, amount: toReturn, cash_register_id: cashRegister.id }] : [],
                        reason,
                    },
                })
            }
            return true
        } catch {
            showToast('No se pudo guardar en este equipo. Intenta de nuevo.', 'error')
            return false
        } finally {
            busyRef.current = false
            setProcessing(false)
        }
    }

    /** «Guardar cambios». Si se quita algo o hay que devolver dinero, primero se confirma. */
    const submitEdit = async (then: 'pay' | 'done', reason: string | null = null, refundMethod: PaymentMethod | null = null, confirmed = false) => {
        if (!editing || !editingOrder) return
        if (editBlocked) { showToast(editBlocked, 'error'); return }
        if (!confirmed && diff && (diff.remove.length > 0 || toReturn > 0)) { setConfirmEdit(then); return }
        const orderId = editing.id
        const due = toCharge
        const giveBack = toReturn
        if (!(await saveEdit(reason, refundMethod))) return
        cancelEditingOrder()
        setView('accounts')
        if (then === 'pay' && due > 0) openPaymentFor(orderId, 'cash')
        if (giveBack > 0) setReturned({ amount: giveBack, method: refundMethod || 'cash' })
        void loadOpenOrders()
    }

    // ── Abrir turno sin salir del cobro ──
    const openShift = async (amount: number): Promise<void> => {
        const uid = await getUserId()
        if (!uid || !businessId) return
        const register = { id: newId(), business_id: businessId, branch_id: branchId, opened_by: uid, opened_at: new Date().toISOString(), opening_amount: amount, status: 'open' as const }
        await commit({ kind: 'open_register', register })
        setCashRegister(register as unknown as CashRegister)
    }

    // ── Crear la orden (cobrada o no) ──

    const createOrder = async (tender: { method: PaymentMethod; amount: number; received: number | null; reference: string } | null) => {
        if (!orderItems.length) return null
        if (discountAmount > 0 && !discountReason.trim()) { showToast('Ingresa el motivo del descuento', 'error'); return null }
        const customerData = customerFields()
        if (!customerData) return null
        if (!(await limitAllows())) return null
        const userId = await getUserId()
        if (!userId) return null
        const at = new Date().toISOString()
        const orderId = newId()
        const number = nextCallNumber(openOrders, lastIssued())
        const payment: PaymentRow | null = tender && cashRegister && tender.amount > 0 ? {
            id: newId(), order_id: orderId, business_id: businessId, cash_register_id: cashRegister.id, amount: tender.amount,
            method: tender.method, status: 'paid', paid_at: at, created_by: userId,
            cash_received: tender.received, reference: tender.reference.trim() || null,
        } : null
        // Con monitor de cocina lo pagado entra preparándose; en mostrador sin cocina ya está listo.
        const status = !payment ? 'OPEN'
            : operationMode === 'counter' ? 'READY' : kitchenEnabled ? 'IN_PREP' : 'OPEN'
        const label = tableNumber.trim()
        const r = await commit({
            kind: 'create', localFolio: '',
            order: {
                id: orderId, business_id: businessId, branch_id: branchId, status, service_type: serviceType,
                table_number: label || null, ...customerData,
                subtotal_snapshot: subtotal, discount_amount: round2(discountAmount), discount_reason: discountReason.trim() || null,
                discount_percent: discountType === 'percent' && discountAmount > 0 ? Math.min(100, parseFloat(discountValue) || 0) : null,
                total_snapshot: total, created_by: userId, created_at: at,
                call_number: number, tracks_prep: true, queue_at: at,
            },
            items: rows(orderItems, orderId),
            payment,
        })
        rememberNumber(number)
        void rememberCustomerLocal(businessId, { name: customerData.customer_name, phone: customerData.customer_phone, address: customerData.delivery_address, reference: customerData.delivery_reference })
        return { orderId, folio: r.folio || '', number, label, at }
    }

    /** Guardar sin cobrar (a cocina / paga al recoger). */
    const handleSendToKitchen = async () => {
        if (busyRef.current || !orderItems.length || editing) return
        busyRef.current = true
        setProcessing(true)
        try {
            const r = await createOrder(null)
            if (r) {
                restore(null)
                setMobileTab('catalog')
                setView('accounts')
                void loadOpenOrders()
            }
        } finally {
            busyRef.current = false
            setProcessing(false)
        }
    }

    // ── Cobrar ──

    const openPayment = (method: PaymentMethod = 'cash') => {
        if (editing || !orderItems.length) return
        setPaymentMethod(method)
        setPayTarget({ type: 'draft' })
    }
    const openPaymentFor = (orderId: string, method: PaymentMethod = 'cash') => {
        setPaymentMethod(method)
        setPayTarget({ type: 'order', id: orderId })
    }
    const closePayment = () => setPayTarget(null)

    const payingOrder = payTarget?.type === 'order' ? openOrders.find((o) => o.id === payTarget.id) ?? null : null
    const payingTotal = payTarget?.type === 'order' ? (payingOrder ? balanceOf(payingOrder) : 0) : total

    /** `amount`: lo que se cobra ahora (puede ser una parte). `expected`: el saldo que estaba en pantalla. */
    const handlePayment = async (method: PaymentMethod, amount: number, received: number | null, reference: string, expected: number) => {
        if (busyRef.current || !payTarget) return
        if (!cashRegister) { showToast('Abre tu turno antes de cobrar', 'error'); return }
        if (cents(expected) !== cents(payingTotal)) { showToast('El total cambió. Revisa el importe.', 'error'); return }
        if (!(amount > 0) || cents(amount) > cents(payingTotal)) { showToast('Revisa el importe a cobrar', 'error'); return }
        if (method === 'cash' && received !== null && cents(received) < cents(amount)) { showToast('El monto recibido debe ser igual o mayor', 'error'); return }
        busyRef.current = true
        setProcessing(true)
        try {
            const change = received !== null ? (cents(received) - cents(amount)) / 100 : 0
            if (payTarget.type === 'order') {
                const order = payingOrder
                const userId = await getUserId()
                if (!order || !userId) return
                await commit({
                    kind: 'pay', orderId: order.id, tracks: !!order.tracks_prep,
                    payment: {
                        id: newId(), order_id: order.id, business_id: businessId, cash_register_id: cashRegister.id, amount,
                        method, status: 'paid', paid_at: new Date().toISOString(), created_by: userId,
                        cash_received: received, reference: reference.trim() || null,
                    },
                })
                setPrintArmed(false)
                // No se imprime solo: se muestra el cambio y se pregunta.
                if (change > 0 || (isOnline() && printEnabled)) {
                    setPrintPrompt({ order, cash: received !== null ? { received, change } : undefined })
                }
                setPayTarget(null)
            } else {
                const items = [...orderItems]
                const sale = { subtotal, discountAmount, discountReason: discountReason.trim(), total, serviceType }
                const r = await createOrder({ method, amount, received, reference })
                if (!r) return
                setCompletedOrder({
                    folio: r.folio, orderId: r.orderId, items, ...sale, paymentMethod: method, date: r.at,
                    cashReceived: method === 'cash' && received !== null && change > 0 ? received : undefined,
                    changeAmount: method === 'cash' ? change : undefined,
                    charged: amount, number: r.number, who: r.label,
                })
                setPrintArmed(false)
                setShowConfirmation(true)
                setPayTarget(null)
                restore(null)
                setMobileTab('catalog')
            }
            void loadOpenOrders()
        } finally {
            busyRef.current = false
            setProcessing(false)
        }
    }

    // ── Preparar, entregar y adelantar ──

    const once = async (fn: () => Promise<void>) => {
        if (busyRef.current) return
        busyRef.current = true
        try { await fn(); void loadOpenOrders() } finally { busyRef.current = false }
    }
    const setStatus = (o: OpenOrder, from: string[], to: 'OPEN' | 'READY' | 'DELIVERED') =>
        commit({ kind: 'status', orderId: o.id, from, to, at: new Date().toISOString(), dispatch: to === 'DELIVERED' && o.service_type === 'delivery' })
    const markReady = (o: OpenOrder) => once(async () => {
        await setStatus(o, ['OPEN', 'IN_PREP', 'PAID'], 'READY')
        toastApi.show(`${whoOf(o)} listo`, { tone: 'info', duration: 5000, action: { label: 'Deshacer', onClick: () => void once(async () => { await setStatus(o, ['READY'], 'OPEN') }) } })
    })
    const deliver = (o: OpenOrder) => once(async () => { await setStatus(o, ['READY', 'DELIVERED'], 'DELIVERED') })
    const moveFirst = (o: OpenOrder, first: OpenOrder) => once(async () => {
        await commit({ kind: 'queue_swap', orderId: o.id, at: arrivedAt(o), otherId: first.id, otherAt: arrivedAt(first) })
    })

    // ── Cancelar un pedido (pagado o no) ──
    const openCancel = (o: OpenOrder) => { setCancellingOrder(o); setCancelReason('') }
    /** `give`: qué hacer con lo pagado: devolverlo por un medio, o conservarlo. */
    const handleCancelOrder = async (give: PaymentMethod | 'keep' | null) => {
        const o = cancellingOrder
        const reason = cancelReason.trim()
        if (!o || !reason || busyRef.current) return
        const paid = o.paid
        if (paid > 0 && !give) return
        if (paid > 0 && give !== 'keep' && !cashRegister) { showToast('Abre tu turno para devolver dinero', 'error'); return }
        busyRef.current = true
        setProcessing(true)
        try {
            const base: Record<string, number> = {}
            for (const i of o.items) if (i.id) base[i.id] = i.quantity
            await commit({
                kind: 'edit', orderId: o.id, at: new Date().toISOString(),
                edit: {
                    id: newId(), order_id: o.id, base, add: [], remove: [], notes: [], reason, cancel: true,
                    keep_money: give === 'keep',
                    refunds: paid > 0 && give && give !== 'keep' ? [{ id: newId(), method: give, amount: paid, cash_register_id: cashRegister!.id }] : [],
                },
            })
            if (editing?.id === o.id) cancelEditingOrder()
            setCancellingOrder(null)
            setCancelReason('')
            if (paid > 0 && give && give !== 'keep') setReturned({ amount: paid, method: give })
            void loadOpenOrders()
        } finally {
            busyRef.current = false
            setProcessing(false)
        }
    }

    const handleFinalizeOrder = async (order: OpenOrder) => {
        setProcessing(true)
        const r = await commit({ kind: 'close', orderId: order.id })
        setProcessing(false)
        if (r.ok && !r.queued) loadOpenOrders()
    }

    const handleReprintFromSidebar = async (order: OpenOrder) => {
        if (!canPrint) return
        const label = order.table_number || order.customer_name || `#${order.folio}`
        const okPrint = await confirm({
            title: 'Imprimir ticket',
            message: `¿Imprimir el ticket de ${label}?`,
            confirmText: 'Imprimir',
        })
        if (!okPrint) return
        if (printAgentConfigured) {
            await sendTicketToPrinter(order.id, undefined, () => { void reprintInBrowser(order) })
            return
        }
        await reprintInBrowser(order)
    }

    const reprintInBrowser = async (order: OpenOrder) => {
        // Orden completa y TODOS sus pagos (en paralelo): el ticket dice PAGADO solo si de verdad
        // se cubrió el total; un pedido por teléfono sin cobrar sale como NO PAGADO.
        let fullOrder: Record<string, unknown> & { subtotal_snapshot?: number; discount_amount?: number; total_snapshot?: number; discount_reason?: string | null; customer_name?: string | null; customer_phone?: string | null; delivery_address?: string | null; delivery_reference?: string | null; pay_with?: number | null } | null = null
        let payments: { amount: number; method: string }[] | null = null
        if (isOnline() && !order.pending) {
            try {
                const [o, p] = await withTimeout(Promise.all([
                    supabase.from('orders').select('*').eq('id', order.id).single(),
                    supabase.from('payments').select('amount, method').eq('order_id', order.id).eq('status', 'paid').is('deleted_at', null),
                ]), 8000)
                if (!o.error) fullOrder = o.data
                if (!p.error) payments = p.data
            } catch { /* sin conexión: datos guardados */ }
        }

        const orderTotal = order.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0)
        const subtotal = fullOrder?.subtotal_snapshot ?? order.subtotal_snapshot ?? orderTotal
        const discount = fullOrder?.discount_amount ?? order.discount_amount ?? 0
        const total = fullOrder?.total_snapshot ?? (subtotal - discount)
        const paidAmount = payments ? payments.reduce((s: number, p: { amount: number }) => s + Number(p.amount), 0) : order.paid

        setReprintOrder({
            folio: order.folio,
            date: order.created_at,
            serviceType: (order.service_type as 'dine_in' | 'takeaway' | 'delivery') || 'dine_in',
            items: order.items.map(i => ({ name: i.name_snapshot, quantity: i.quantity, price: i.price_snapshot, notes: i.notes ?? undefined, category: ticketCategory(i.product_id) })),
            subtotal,
            discountAmount: discount,
            discountReason: (fullOrder ? fullOrder.discount_reason : order.discount_reason) || undefined,
            total,
            paymentMethod: ((payments || [])[0]?.method as 'cash' | 'card' | 'transfer') || 'cash',
            paidAmount,
            customerName: (fullOrder ? fullOrder.customer_name : order.customer_name) ?? order.table_number,
            customerPhone: (fullOrder ? fullOrder.customer_phone : order.customer_phone) ?? null,
            deliveryAddress: (fullOrder ? fullOrder.delivery_address : order.delivery_address) ?? null,
            deliveryReference: (fullOrder ? fullOrder.delivery_reference : order.delivery_reference) ?? null,
            payWith: (fullOrder ? fullOrder.pay_with : order.pay_with) != null ? Number(fullOrder ? fullOrder.pay_with : order.pay_with) : null,
        })

        setTimeout(() => { window.print() }, 150)
    }

    /** "Imprimir: Sí/No". Al apagar se avisa que se cancelan los tickets en espera. */
    const canTogglePrint = branchPrints && (ctxRole === 'OWNER' || ctxRole === 'ADMIN' || ctxRole === 'CASHIER')
    const togglePrinting = async () => {
        if (togglingPrint) return
        if (!isOnline()) { showToast('Sin internet: la impresión se cambia con conexión', 'error'); return }
        const next = !printEnabled
        if (!next) {
            const ok = await confirm({
                title: 'Apagar impresión',
                message: 'No se imprimirán tickets hasta que la vuelvas a prender. Los tickets que estaban esperando se cancelan.',
                confirmText: 'Apagar', variant: 'danger',
            })
            if (!ok) return
        }
        setTogglingPrint(true)
        const r = await setPrintingEnabled(next)
        setTogglingPrint(false)
        if (!r.ok) { showToast(r.error, 'error'); return }
        setPrintEnabled(r.enabled)
    }

    return {
        supabase, businessId, branchId, branch, branchCount, dineInEnabled, ctxRole, canCancel, canDiscount, canRefund, canPrepare,
        loading, noOfflineData, loadData, cashRegister, categories, products, filteredProducts, selectedCategory, setSelectedCategory,
        productSearch, setProductSearch, searchRef, searchTerm, qtyInOrder, extrasFor, ticketCategory,
        kitchenEnabled, operationMode, businessName, printAgentConfigured, printEnabled, togglingPrint, canPrint, canTogglePrint, togglePrinting,
        printPrompt, setPrintPrompt, printArmed, online,
        customer, orderItems, setOrderItems, itemCount, subtotal, total, discountAmount,
        editing, editingOrderId: editing?.id ?? null, editingOrderLabel: editing?.label ?? '', editingOrder, editStale, diff, itemsChanged,
        editingDetailsChanged, paidSoFar, toReturn, toCharge, prepared, editBlocked, startEdit, editById, cancelEditingOrder, submitEdit,
        confirmEdit, setConfirmEdit, returned, setReturned,
        quickAddProduct, openCustomizeModal, confirmAddProduct, showCustomizeModal, setShowCustomizeModal, customizingProduct,
        customQuantity, setCustomQuantity, customNotes, setCustomNotes, customExtraIds, setCustomExtraIds,
        updateQuantity, lineEdit, setLineEdit, lineBeingEdited, openLineEditor, saveLineEdit, splitLineEdit, removeLineEdit,
        showVoice, setShowVoice, applyVoiceOrder, waMenuOrder, setWaMenuOrder, handleResendSummary,
        handleSendToKitchen, openPayment, openPaymentFor, closePayment, payTarget, openShift,
        paymentMethod, setPaymentMethod, processing, serviceType, setServiceType,
        discountType, setDiscountType, discountValue, setDiscountValue, discountReason, setDiscountReason,
        showDiscountSection, setShowDiscountSection, payingOrder, payingTotal,
        handlePayment, showConfirmation, setShowConfirmation, completedOrder, setCompletedOrder, reprintOrder, reprintInBrowser, sendTicketToPrinter,
        handleDispatch, handleFinalizeOrder, handleReprintFromSidebar, markReady, deliver, moveFirst, markWaSeen,
        openOrders, loadingOpenOrders, loadOpenOrders, realtimeStatus, slaTick, resendingId, sentId,
        cancellingOrder, setCancellingOrder, cancelReason, setCancelReason, openCancel, handleCancelOrder,
        pickupPoints, pickupOrder, setPickupOrder, pickupSending, sendPickup,
        limitInfo, showLimitModal, setShowLimitModal, view, setView, mobileTab, setMobileTab,
    }
}

export type PosController = ReturnType<typeof usePosController>
