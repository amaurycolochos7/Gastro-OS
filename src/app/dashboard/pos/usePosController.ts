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
import { applyOpLocal, describeOp, type PosOp, type ItemRow, type PaymentRow, isPaidOrder, orderTotalOf } from '@/lib/offline/pos-ops'
import { hasPermission } from '@/lib/permissions'
import { enqueue, onSynced, onSyncFailed, pendingOps, waitOrderSynced } from '@/lib/offline/outbox'
import { isOnline, markOffline, onOnlineChange, withTimeout } from '@/lib/offline/net'
import { newId } from '@/lib/offline/store'
import { effectiveRegister, refreshSummarySnapshot } from '@/lib/offline/cash-local'
import { baseKey, loadCached, saveCached, nextLocalFolio, syncCustomers, rememberCustomerLocal } from '@/lib/offline/pos-cache'
import { fetchPosBase } from '@/lib/offline/pos-base'
import type { OrderCardActions } from './OpenOrderCard'
import { useWaUpdateChime } from './WaOrderInbox'
import { useOpenOrders } from './useOpenOrders'
import { useCustomer } from './useCustomer'
import {
    unitPrice, composeNotes, sameExtras, round2, orderEditPatch, baseOf,
    type BaseData, type CompletedOrder, type ItemExtra, type MobileTab, type OpenOrder, type OpenOrderItem, type OrderItem, type ServiceType,
} from './model'

export function usePosController() {
    const supabase = createClient()
    // Negocio y usuario ya vienen del layout (servidor): sin getUser + membresía desde el navegador.
    const { businessId: ctxBusinessId, userId: ctxUserId, role: ctxRole, branchId, branches, branchCount, dineInEnabled, permissionOverrides } = useBusiness()
    const canCancel = !!ctxRole && hasPermission(ctxRole, 'order:cancel', permissionOverrides)
    const canDiscount = !!ctxRole && hasPermission(ctxRole, 'order:discount', permissionOverrides)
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

    // Orden que se está armando
    const [orderItems, setOrderItems] = useState<OrderItem[]>([])
    const [editingOrderId, setEditingOrderId] = useState<string | null>(null)
    const [editingOrderLabel, setEditingOrderLabel] = useState('')
    const [editingOrderItems, setEditingOrderItems] = useState<OpenOrderItem[]>([])
    const customer = useCustomer({ supabase, businessId, editing: !!editingOrderId })
    const {
        tableNumber, setTableNumber, customerPhone, setCustomerPhone, deliveryAddress, setDeliveryAddress,
        deliveryReference, setDeliveryReference, payWith, setPayWith, clearSuggestions, resetDeliveryFields,
    } = customer
    const [showVoice, setShowVoice] = useState(false)
    const [waMenuOrder, setWaMenuOrder] = useState<OpenOrder | null>(null)

    // Payment
    const [showPaymentModal, setShowPaymentModal] = useState(false)
    const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash')
    const [processing, setProcessing] = useState(false)
    const [serviceType, setServiceType] = useState<ServiceType>(defaultServiceType)
    const [discountType, setDiscountType] = useState<'percent' | 'fixed'>('percent')
    const [discountValue, setDiscountValue] = useState('')
    const [discountReason, setDiscountReason] = useState('')
    const [cashReceived, setCashReceived] = useState('')
    const [showDiscountSection, setShowDiscountSection] = useState(false)
    const [showConfirmation, setShowConfirmation] = useState(false)
    const [completedOrder, setCompletedOrder] = useState<CompletedOrder | null>(null)
    // Paying an open order directly
    const [payingOpenOrderId, setPayingOpenOrderId] = useState<string | null>(null)
    const [alreadyPaidAmount, setAlreadyPaidAmount] = useState(0)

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
    const [mobileTab, setMobileTab] = useState<MobileTab>('catalog')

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
    const busyDialog = showPaymentModal || !!printPrompt || showConfirmation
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

    const discountAmount = useMemo(() => {
        const value = parseFloat(discountValue) || 0
        if (value <= 0) return 0
        return discountType === 'percent'
            ? Math.min(subtotal, subtotal * (value / 100))
            : Math.min(subtotal, value)
    }, [discountType, discountValue, subtotal])

    const total = subtotal - discountAmount
    // Sin escribir nada se entiende «pagó exacto» (un toque menos).
    const changeAmount = paymentMethod === 'cash' && cashReceived
        ? Math.max(0, (parseFloat(cashReceived) || 0) - total) : 0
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
    const filteredProducts = searchTerm
        ? products.filter(p => normalizeSearch(p.name).includes(searchTerm) || (p.category_id ? (categoryName.get(p.category_id) || '').includes(searchTerm) : false))
        : selectedCategory
            ? products.filter(p => p.category_id === selectedCategory) : products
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
    }, [supabase, ctxBusinessId, getUserId, branchId, branchKey, branchPrints])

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
            if (e.key === 'F2' && !typing && !editingOrderId && orderItems.length > 0 && !showPaymentModal) {
                e.preventDefault()
                setShowPaymentModal(true)
            }
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [editingOrderId, orderItems.length, showPaymentModal])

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

    const itemRows = (orderId: string): ItemRow[] => orderItems.map(item => ({
        id: newId(), order_id: orderId, business_id: businessId,
        product_id: item.product.id, name_snapshot: item.product.name,
        price_snapshot: unitPrice(item), quantity: item.quantity,
        notes: formatNotesForDB(item) || null,
    }))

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

    // ── Retomar (select open order) ──

    const handleRetomar = async (order: OpenOrder) => {
        // Una orden nueva a medio capturar no se descarta sin preguntar.
        if (!editingOrderId && orderItems.length > 0) {
            const discard = await confirm({
                title: 'Hay una orden sin guardar',
                message: 'Si abres esta cuenta se quitan los productos que acabas de capturar.',
                confirmText: 'Quitar y abrir', variant: 'danger',
            })
            if (!discard) return
        }
        markWaSeen(order)
        setEditingOrderId(order.id)
        setEditingOrderLabel(order.table_number || order.folio)
        setEditingOrderItems(order.items)
        setTableNumber(order.table_number || '')
        setCustomerPhone(order.customer_phone ? formatPhone(order.customer_phone) : '')
        // Datos del envío de la orden: se pueden corregir desde aquí.
        setServiceType((order.service_type as ServiceType) || 'dine_in')
        setDeliveryAddress(order.delivery_address || '')
        setDeliveryReference(order.delivery_reference || '')
        setPayWith(order.pay_with != null && Number(order.pay_with) > 0 ? String(Number(order.pay_with)) : '')
        clearSuggestions()
        setOrderItems([]) // New items to add start empty
        setPayingOpenOrderId(null)
        setMobileTab('builder')
        setView('sell')
    }

    const cancelEditingOrder = () => {
        setEditingOrderId(null)
        setEditingOrderLabel('')
        setEditingOrderItems([])
        setOrderItems([])
        setTableNumber('')
        setCustomerPhone('')
        setServiceType(defaultServiceType)
        resetDeliveryFields()
        setPayingOpenOrderId(null)
    }

    // ── Datos de una orden ya creada (Retomar): nombre, teléfono, tipo de servicio y datos del envío ──
    // Si antes no tenía teléfono, al guardarlo el servidor le manda el resumen por WhatsApp.
    const editingOrder = editingOrderId ? openOrders.find(o => o.id === editingOrderId) : null
    const editDraft = editingOrder
        ? orderEditPatch(editingOrder, { label: tableNumber, phone: customerPhone, serviceType, address: deliveryAddress, reference: deliveryReference, payWith })
        : null
    const editingDetailsChanged = !!editDraft && Object.keys(editDraft.patch).length > 0

    const handleSaveOrderDetails = async () => {
        if (!editingOrder || !editDraft) return
        if (editDraft.error) { showToast(editDraft.error, 'error'); return }
        if (!editingDetailsChanged) return
        setProcessing(true)
        const r = await commit({ kind: 'details', orderId: editingOrder.id, patch: editDraft.patch, base: baseOf(editingOrder, editDraft.patch) })
        setProcessing(false)
        if (r.ok) {
            showToast('Datos del pedido guardados')
            if (editDraft.patch.table_number !== undefined) setEditingOrderLabel(editDraft.patch.table_number || editingOrder.folio)
            if (!r.queued) loadOpenOrders()
        }
    }

    // ── Cancel order ──

    const handleCancelOrder = async () => {
        if (!cancellingOrder || !cancelReason.trim()) return
        setProcessing(true)
        const r = await commit({ kind: 'cancel', orderId: cancellingOrder.id, reason: cancelReason.trim() })
        // Si se estaba editando esa orden, se sale del editor
        if (r.ok && editingOrderId === cancellingOrder.id) cancelEditingOrder()
        setCancellingOrder(null)
        setCancelReason('')
        setProcessing(false)
        if (r.ok && !r.queued) loadOpenOrders()
    }

    // ── Send to Kitchen (new or add to existing) ──

    const handleSendToKitchen = async () => {
        if (orderItems.length === 0) return
        setProcessing(true)
        const userId = await getUserId()
        if (!userId) { setProcessing(false); return }

        if (editingOrderId) {
            // Agregar productos a una orden existente. Si ya estaba Pagada, vuelve a Abierta.
            const currentOrder = openOrders.find(o => o.id === editingOrderId)
            // Si cambiaron datos del pedido al retomar y no tocaron "Guardar cambios", se guardan aquí.
            if (editDraft?.error) { showToast(editDraft.error, 'error'); setProcessing(false); return }
            if (editingDetailsChanged && editDraft) {
                const d = await commit({ kind: 'details', orderId: editingOrderId, patch: editDraft.patch, base: currentOrder ? baseOf(currentOrder, editDraft.patch) : undefined })
                if (!d.ok) { setProcessing(false); return }
            }
            const r = await commit({
                kind: 'add_items', orderId: editingOrderId, items: itemRows(editingOrderId),
                reopen: currentOrder?.status === 'PAID',
            })
            if (!r.ok) { setProcessing(false); return }
            cancelEditingOrder()
        } else {
            // Orden nueva abierta
            const customer = customerFields()
            if (!customer) { setProcessing(false); return }
            if (!(await limitAllows())) { setProcessing(false); return }
            const orderId = newId()
            const r = await commit({
                kind: 'create', localFolio: '',
                order: {
                    id: orderId, business_id: businessId, branch_id: branchId, status: 'OPEN',
                    service_type: serviceType,
                    table_number: tableNumber.trim() || null,
                    ...customer,
                    subtotal_snapshot: subtotal, discount_amount: 0, discount_reason: null, total_snapshot: total,
                    created_by: userId, created_at: new Date().toISOString(),
                },
                items: itemRows(orderId),
                payment: null,
            })
            if (!r.ok) { setProcessing(false); return }
            void rememberCustomerLocal(businessId, { name: customer.customer_name, phone: customer.customer_phone, address: customer.delivery_address, reference: customer.delivery_reference })
            // No se imprime solo: el ticket (NO PAGADO, con dirección y cambio) sale cuando se toca
            // el botón de imprimir de la tarjeta.
            setOrderItems([]); setTableNumber(''); setCustomerPhone(''); resetDeliveryFields(); setServiceType(defaultServiceType)
        }
        setProcessing(false)
        loadOpenOrders()
        // Queda lista para la siguiente venta; la cuenta está en «Cuentas».
        showToast(kitchenEnabled ? 'Enviado a cocina' : 'Cuenta guardada')
        setMobileTab('catalog')
        setView('sell')
    }

    // ── Payment (direct or for open order) ──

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

    const handleOpenPaymentForOrder = async (order: OpenOrder) => {
        // Lo ya pagado viene con la cuenta (se mantiene al día en vivo): el cobro abre al instante.
        const paidSoFar = order.paid

        // Cobrar no debe tirar lo capturado y aún no enviado.
        if (orderItems.length > 0) {
            showToast('Hay productos sin enviar: envíalos o quítalos antes de cobrar', 'error')
            return
        }

        // Check if already fully paid
        if (isPaidOrder(order)) {
            // Already fully paid — just mark as PAID if not already
            if (order.status !== 'PAID') {
                const r = await commit({ kind: 'pay', orderId: order.id, payment: null })
                if (!r.ok) return
                if (!r.queued) loadOpenOrders()
            }
            showToast(`${order.table_number || order.folio} ya está pagada`, 'error')
            return
        }

        setAlreadyPaidAmount(paidSoFar)
        setPayingOpenOrderId(order.id)
        setEditingOrderId(order.id)
        setEditingOrderLabel(order.table_number || order.folio)
        setEditingOrderItems(order.items)
        setOrderItems([])
        // Pedido por teléfono con "paga con": el repartidor trae ese billete → se precarga.
        setCashReceived(order.pay_with ? String(Number(order.pay_with)) : '')
        setPaymentMethod('cash')
        setShowPaymentModal(true)
    }

    const payingRef = useRef(false)
    const handlePayment = async () => {
        if (payingRef.current) return
        payingRef.current = true
        try { await handlePaymentNow() } finally { payingRef.current = false }
    }
    const handlePaymentNow = async () => {
        if (!cashRegister) { showToast('Debes abrir caja antes de cobrar', 'error'); return }

        // Validate cash amount when paying with cash
        if (paymentMethod === 'cash') {
            const received = cashReceived ? parseFloat(cashReceived) || 0 : payingTotal
            if (received < payingTotal) {
                showToast('El monto recibido debe ser igual o mayor al total', 'error')
                return
            }
        }

        // If paying an open order
        if (payingOpenOrderId) {
            setProcessing(true)
            const userId = await getUserId()
            if (!userId) { setProcessing(false); return }
            const order = openOrders.find(o => o.id === payingOpenOrderId)
            if (!order) { setProcessing(false); return }
            // Solo se cobra lo que falta
            const remaining = round2(orderTotalOf(order) - alreadyPaidAmount)
            const payment: PaymentRow | null = remaining > 0 ? {
                id: newId(), order_id: payingOpenOrderId, business_id: businessId,
                cash_register_id: cashRegister.id, amount: remaining,
                method: paymentMethod, status: 'paid',
                paid_at: new Date().toISOString(), created_by: userId,
            } : null
            const r = await commit({ kind: 'pay', orderId: payingOpenOrderId, payment })
            if (!r.ok) { setProcessing(false); return }
            // No se imprime solo: se pregunta (Imprimir / No) para decidir rápido.
            // Sin internet o con la impresión apagada no hay impresión: no se pregunta.
            if (isOnline() && printEnabled) {
                const received = paymentMethod === 'cash' ? parseFloat(cashReceived) || undefined : undefined
                setPrintArmed(false)
                setPrintPrompt({
                    order,
                    cash: received ? { received, change: Math.max(0, received - payingTotal) } : undefined,
                })
            }
            setShowPaymentModal(false)
            cancelEditingOrder()
            setProcessing(false)
            if (!r.queued) loadOpenOrders()
            return
        }

        // Venta directa (orden nueva cobrada al momento)
        if (orderItems.length === 0) return
        if (discountAmount > 0 && !discountReason.trim()) {
            showToast('Ingresa el motivo del descuento', 'error'); return
        }
        const customer = customerFields()
        if (!customer) return
        setProcessing(true)
        if (!(await limitAllows())) { setProcessing(false); return }
        const userId = await getUserId()
        if (!userId) { setProcessing(false); return }
        const initialStatus = operationMode === 'restaurant' ? 'IN_PREP' : 'READY'
        const orderId = newId()
        const now = new Date().toISOString()
        const r = await commit({
            kind: 'create', localFolio: '',
            order: {
                id: orderId, business_id: businessId, branch_id: branchId, status: initialStatus,
                service_type: serviceType, table_number: null,
                ...customer,
                subtotal_snapshot: subtotal,
                discount_amount: discountAmount,
                discount_reason: discountReason.trim() || null,
                total_snapshot: total, created_by: userId, created_at: now,
            },
            items: itemRows(orderId),
            payment: {
                id: newId(), order_id: orderId, business_id: businessId,
                cash_register_id: cashRegister.id, amount: round2(total),
                method: paymentMethod, status: 'paid', paid_at: now, created_by: userId,
            },
        })
        if (!r.ok) { setProcessing(false); loadOpenOrders(); return }
        void rememberCustomerLocal(businessId, { name: customer.customer_name, phone: customer.customer_phone, address: customer.delivery_address, reference: customer.delivery_reference })
        const folio = r.folio || ''
        const order = { id: orderId }
        setCompletedOrder({
            folio, orderId: order.id, items: [...orderItems], subtotal,
            discountAmount, discountReason: discountReason.trim(), total,
            paymentMethod, serviceType, date: new Date().toISOString(),
            cashReceived: paymentMethod === 'cash' ? parseFloat(cashReceived) || undefined : undefined,
            changeAmount: paymentMethod === 'cash' ? changeAmount : undefined,
        })
        // No se imprime solo: "Venta completada" pregunta (Imprimir ticket / No, nueva venta).
        setPrintArmed(false)
        setShowConfirmation(true)
        setOrderItems([]); setShowPaymentModal(false); setProcessing(false)
        setTableNumber(''); setCustomerPhone(''); resetDeliveryFields()
        setDiscountValue(''); setDiscountReason(''); setDiscountType('percent')
        setCashReceived(''); setShowDiscountSection(false)
        if (!r.queued) loadOpenOrders()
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

    const actionsRef = useRef<OrderCardActions | null>(null)
    useEffect(() => {
        actionsRef.current = {
            retomar: handleRetomar, dispatch: handleDispatch, finalize: handleFinalizeOrder, pay: handleOpenPaymentForOrder,
            whatsapp: (o) => setWaMenuOrder(o), print: handleReprintFromSidebar,
            cancel: (o) => { setCancellingOrder(o); setCancelReason('') },
            pickup: (o) => { markWaSeen(o); setPickupOrder(o) },
        }
    })
    const cardActions = useMemo<OrderCardActions>(() => ({
        retomar: (o) => actionsRef.current?.retomar(o),
        dispatch: (o) => actionsRef.current?.dispatch(o),
        finalize: (o) => actionsRef.current?.finalize(o),
        pay: (o) => actionsRef.current?.pay(o),
        whatsapp: (o) => actionsRef.current?.whatsapp(o),
        print: (o) => actionsRef.current?.print(o),
        cancel: (o) => actionsRef.current?.cancel(o),
        pickup: (o) => actionsRef.current?.pickup(o),
    }), [])


    // Totales de la cuenta que se está cobrando o editando
    const payingOrder = payingOpenOrderId ? openOrders.find(o => o.id === payingOpenOrderId) : null
    const payingTotal = payingOrder ? round2(orderTotalOf(payingOrder) - alreadyPaidAmount) : total
    const editingBase = editingOrderId ? orderTotalOf({ items: editingOrderItems, discount_amount: editingOrder?.discount_amount }) : 0

    const openPayment = () => {
        if (editingOrderId) { const o = openOrders.find(x => x.id === editingOrderId); if (o) void handleOpenPaymentForOrder(o); return }
        if (!orderItems.length) return
        setCashReceived('')
        setShowPaymentModal(true)
    }
    const closePayment = () => {
        setShowPaymentModal(false)
        // Si se abrió desde una tarjeta, se suelta la cuenta sin cambiarla.
        if (payingOpenOrderId) cancelEditingOrder()
    }

    return {
        supabase, businessId, branchId, branch, branchCount, dineInEnabled, ctxRole, canCancel, canDiscount,
        commit, itemRows, customerFields, limitAllows, getUserId, permissionOverrides,
        loading, noOfflineData, loadData, cashRegister, categories, products, filteredProducts, selectedCategory, setSelectedCategory,
        productSearch, setProductSearch, searchRef, searchTerm, qtyInOrder, extrasFor, ticketCategory,
        kitchenEnabled, businessName, printAgentConfigured, printEnabled, togglingPrint, canPrint, canTogglePrint, togglePrinting,
        printPrompt, setPrintPrompt, printArmed, online,
        customer, orderItems, setOrderItems, itemCount, subtotal, total, discountAmount, changeAmount,
        editingOrderId, editingOrderLabel, editingOrderItems, editingOrder, editDraft, editingDetailsChanged, editingBase,
        quickAddProduct, openCustomizeModal, confirmAddProduct, showCustomizeModal, setShowCustomizeModal, customizingProduct,
        customQuantity, setCustomQuantity, customNotes, setCustomNotes, customExtraIds, setCustomExtraIds,
        updateQuantity, lineEdit, setLineEdit, lineBeingEdited, openLineEditor, saveLineEdit, splitLineEdit, removeLineEdit,
        showVoice, setShowVoice, applyVoiceOrder, waMenuOrder, setWaMenuOrder, handleResendSummary,
        handleSaveOrderDetails, cancelEditingOrder, handleSendToKitchen, openPayment, closePayment,
        showPaymentModal, paymentMethod, setPaymentMethod, processing, serviceType, setServiceType,
        discountType, setDiscountType, discountValue, setDiscountValue, discountReason, setDiscountReason,
        showDiscountSection, setShowDiscountSection, cashReceived, setCashReceived, payingOpenOrderId, payingOrder, payingTotal, alreadyPaidAmount,
        handlePayment, showConfirmation, setShowConfirmation, completedOrder, setCompletedOrder, reprintOrder, reprintInBrowser, sendTicketToPrinter,
        openOrders, loadingOpenOrders, loadOpenOrders, realtimeStatus, slaTick, resendingId, sentId, cardActions,
        cancellingOrder, setCancellingOrder, cancelReason, setCancelReason, handleCancelOrder,
        pickupPoints, pickupOrder, setPickupOrder, pickupSending, sendPickup,
        limitInfo, showLimitModal, setShowLimitModal, view, setView, mobileTab, setMobileTab,
    }
}

export type PosController = ReturnType<typeof usePosController>
