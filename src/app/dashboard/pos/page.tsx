'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Icon } from '@/components/ui/Icon'
import { SearchInput, normalizeSearch, FormField, Input, QuantityControl, Checkbox, PHONE_KEYPAD_PROPS, phoneDigits } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { InlineAlert, Badge } from '@/components/ui/Feedback'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Product, Category, CashRegister, PaymentMethod, ProductExtra } from '@/lib/types'
import { checkLimit, LimitResult } from '@/lib/limits'
import { LimitReachedModal } from '@/components/LimitReachedModal'
import TicketPreview from './TicketPreview'
import { VoiceOrderModal, type VoiceOrderResult } from './VoiceOrder'
import { normalizePhone, formatPhone } from '@/lib/whatsapp/phone'
import { printOrderTicket, fetchAutoPrint, setPrintingEnabled } from '@/lib/print/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { applyOpLocal, describeOp, type LocalOrder, type LocalOrderItem, type PosOp, type ItemRow, type PaymentRow, type OrderDetailsPatch } from '@/lib/offline/pos-ops'
import { enqueue, onSynced, onSyncFailed, pendingOps, waitOrderSynced } from '@/lib/offline/outbox'
import { isOnline, isTransientError, markOffline, onOnlineChange, withTimeout } from '@/lib/offline/net'
import { newId } from '@/lib/offline/store'
import { effectiveRegister, refreshSummarySnapshot } from '@/lib/offline/cash-local'
import { baseKey, openKey, loadCached, saveCached, nextLocalFolio, syncCustomers, searchCustomersLocal, rememberCustomerLocal } from '@/lib/offline/pos-cache'
import { SyncStatus } from './SyncStatus'
import { OpenOrderCard, type OrderCardActions } from './OpenOrderCard'
import { WaOrderInbox, useWaUpdateChime } from './WaOrderInbox'
import { ProductTile } from './ProductTile'

// ── Types ──

/** Extra elegido en una línea (copia de nombre y precio: no cambia si luego editan el catálogo). */
interface ItemExtra { id: string; name: string; price: number }

interface OrderItem {
    /** Identidad propia de la línea: dos líneas del mismo producto con notas distintas nunca se mezclan. */
    lineId: string
    product: Product
    quantity: number
    notes?: string
    extras?: ItemExtra[]
}

/** Precio de UNA unidad: producto + extras. */
const unitPrice = (i: OrderItem) => i.product.price + (i.extras || []).reduce((s, e) => s + e.price, 0)
/** Notas que viajan a cocina, ticket y reportes: extras primero ("+ Extra queso") y luego las notas escritas. */
const composeNotes = (i: OrderItem): string | undefined =>
    [(i.extras || []).map(e => `+ ${e.name}`).join(', '), i.notes].filter(Boolean).join(' · ') || undefined
const sameExtras = (a?: ItemExtra[], b?: ItemExtra[]) => (a?.length || 0) === 0 && (b?.length || 0) === 0

type OpenOrderItem = LocalOrderItem

interface CustomerHit {
    id: string
    name: string | null
    phone: string | null
    orders_count: number
    customer_addresses: { address: string; reference: string | null; last_used_at: string | null }[] | null
}

/** Direcciones del cliente, la más reciente primero. En la orden se muestran 2; el resto en "Ver más". */
const recentAddresses = (c: CustomerHit | null) =>
    (c?.customer_addresses ?? [])
        .slice()
        .sort((a, b) => String(b.last_used_at ?? '').localeCompare(String(a.last_used_at ?? '')))
const VISIBLE_ADDRESSES = 2
/** Cuentas abiertas que se dibujan de inicio (el resto, con «Ver las N restantes»). */
const VISIBLE_ORDERS = 24

/** Cuenta abierta (con lo pagado y si tiene cambios sin subir): ver lib/offline/pos-ops.ts */
type OpenOrder = LocalOrder

interface CompletedOrder {
    folio: string
    orderId: string
    items: OrderItem[]
    subtotal: number
    discountAmount: number
    discountReason: string
    total: number
    paymentMethod: PaymentMethod
    serviceType: 'dine_in' | 'takeaway' | 'delivery'
    date: string
    cashReceived?: number
    changeAmount?: number
}

type ServiceType = 'dine_in' | 'takeaway' | 'delivery'
type MobileTab = 'catalog' | 'builder' | 'open-orders'
type RealtimeStatus = 'live' | 'connecting' | 'error'

const OPEN_STATUSES = ['OPEN', 'IN_PREP', 'READY', 'PAID']
const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Datos de una cuenta abierta que el cajero cambió al retomarla (solo lo que realmente cambió).
 * Sirve para corregir nombre, teléfono, tipo de servicio, dirección, referencia y "paga con".
 * Si algo está mal escrito devuelve `error` y no se guarda nada.
 */
function orderEditPatch(
    o: OpenOrder,
    f: { label: string; phone: string; serviceType: ServiceType; address: string; reference: string; payWith: string },
): { patch: OrderDetailsPatch; error: string | null } {
    const patch: OrderDetailsPatch = {}
    const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim()

    const typed = f.phone.trim()
    const phone = typed ? normalizePhone(typed) : null
    if (typed && !phone) return { patch, error: 'El teléfono debe tener 10 dígitos (o déjalo vacío)' }
    if ((phone ?? null) !== (o.customer_phone ?? null)) patch.customer_phone = phone

    // "Mesa / nombre" sirve para las dos cosas: "Mesa 4" o "12" no es un nombre para saludar.
    const label = f.label.trim()
    if (!same(label, o.table_number)) {
        patch.table_number = label || null
        patch.customer_name = label && !/^(mesa\s*)?#?\d+$/i.test(label) ? label : null
    }

    if (f.serviceType !== ((o.service_type as ServiceType) || 'dine_in')) patch.service_type = f.serviceType

    if (f.serviceType === 'delivery') {
        const address = f.address.trim()
        const reference = f.reference.trim()
        if (!same(address, o.delivery_address)) patch.delivery_address = address || null
        if (!same(reference, o.delivery_reference)) patch.delivery_reference = reference || null
        const payTyped = f.payWith.trim()
        const pay = payTyped ? Number(payTyped.replace(/[$,\s]/g, '')) : null
        if (payTyped && (pay === null || !Number.isFinite(pay) || pay < 0)) return { patch, error: '"Paga con" debe ser una cantidad (o déjalo vacío)' }
        const newPay = pay ? round2(pay) : null
        const oldPay = o.pay_with != null && Number(o.pay_with) > 0 ? Number(o.pay_with) : null
        if (newPay !== oldPay) patch.pay_with = newPay
    } else {
        // Si dejó de ser a domicilio, ya no aplican dirección ni "paga con".
        if (o.delivery_address) patch.delivery_address = null
        if (o.delivery_reference) patch.delivery_reference = null
        if (o.pay_with != null) patch.pay_with = null
    }
    return { patch, error: null }
}

type BaseData = {
    business: { operation_mode: string | null; kitchen_enabled: boolean | null; name: string | null } | null
    register: CashRegister | null
    cats: Category[]
    prods: Product[]
    extras?: ProductExtra[]
    agent: boolean
    /** Impresión encendida (interruptor "Imprimir" del POS) */
    printEnabled?: boolean
}

type ServerOrder = Omit<OpenOrder, 'items' | 'paid' | 'paymentIds'> & {
    order_items: OpenOrderItem[] | null
    payments: { id: string; amount: number; status: string; deleted_at: string | null }[] | null
}

const toLocalOrder = ({ order_items, payments, ...o }: ServerOrder): OpenOrder => {
    const paid = (payments || []).filter(p => p.status === 'paid' && !p.deleted_at)
    return { ...o, items: order_items || [], paid: round2(paid.reduce((t, p) => t + Number(p.amount), 0)), paymentIds: paid.map(p => p.id) }
}

// ── Helpers ──

// ── Component ──

/** Botones rápidos de efectivo: exacto + siguientes montos redondos (p. ej. 87 → 87, 90, 100, 200). */
function quickCashAmounts(total: number): number[] {
    if (!(total > 0)) return []
    const out = [Math.round(total * 100) / 100]
    for (const step of [10, 50, 100, 200, 500, 1000]) {
        const v = Math.ceil(total / step) * step
        if (v > total + 0.004 && !out.includes(v)) out.push(v)
        if (out.length >= 4) break
    }
    return out
}

export default function POSPage() {
    const supabase = createClient()
    // Negocio y usuario ya vienen del layout (servidor): sin getUser + membresía desde el navegador.
    const { businessId: ctxBusinessId, userId: ctxUserId, role: ctxRole, branchId, branches, branchCount, dineInEnabled } = useBusiness()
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

    // Builder state
    const [orderItems, setOrderItems] = useState<OrderItem[]>([])
    const [editingOrderId, setEditingOrderId] = useState<string | null>(null)
    const [editingOrderLabel, setEditingOrderLabel] = useState('')
    const [editingOrderItems, setEditingOrderItems] = useState<OpenOrderItem[]>([])
    const [tableNumber, setTableNumber] = useState('')
    // Teléfono del cliente (opcional). Si se pone, le llegan los avisos del pedido por WhatsApp.
    const [customerPhone, setCustomerPhone] = useState('')
    // WhatsApp: ¿está conectado? y ¿el teléfono escrito tiene WhatsApp? (avisa de números mal escritos
    // ANTES de guardar: un dígito mal puesto dejaba al cliente sin resumen ni aviso de "en camino").
    const [waState, setWaState] = useState<{ enabled: boolean; connected: boolean } | null>(null)
    const [waNumber, setWaNumber] = useState<{ phone: string; status: 'checking' | 'yes' | 'no' | 'unknown' } | null>(null)
    // Pedidos por teléfono (llevar / domicilio): dirección, referencia y con cuánto paga.
    // Clientes frecuentes (tabla customers, la llena un trigger al guardar cada pedido): al escribir
    // nombre o teléfono se sugieren; al elegir uno se llenan sus datos y sus direcciones guardadas.
    const [custHits, setCustHits] = useState<CustomerHit[]>([])
    const [custSearchFor, setCustSearchFor] = useState<'name' | 'phone' | null>(null)
    const [selectedCustomer, setSelectedCustomer] = useState<CustomerHit | null>(null)
    const [addrChoice, setAddrChoice] = useState<number | 'new'>('new')
    const [deliveryAddress, setDeliveryAddress] = useState('')
    const [deliveryReference, setDeliveryReference] = useState('')
    const [payWith, setPayWith] = useState('')
    const [showAllAddresses, setShowAllAddresses] = useState(false)
    // Pedido por voz (vista previa editable antes de llenar la orden)
    const [showVoice, setShowVoice] = useState(false)
    // Menú del botón de WhatsApp de una cuenta abierta (resumen / preguntar con cuánto paga)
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

    // Open orders sidebar
    const [openOrders, setOpenOrders] = useState<OpenOrder[]>([])
    const [loadingOpenOrders, setLoadingOpenOrders] = useState(false)
    const [sidebarFilter, setSidebarFilter] = useState<'all' | 'dine_in' | 'takeaway'>('all')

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

    // Realtime
    const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>('connecting')
    const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
    const slaTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
    const [slaTick, setSlaTickForceUpdate] = useState(0)

    // Mobile
    const [mobileTab, setMobileTab] = useState<MobileTab>('catalog')

    // Sin internet: el POS trabaja con lo guardado en el dispositivo y sube los cambios al volver.
    const [online, setOnline] = useState(true)
    const [noOfflineData, setNoOfflineData] = useState(false)
    const serverOrdersRef = useRef<OpenOrder[] | null>(null)
    // WhatsApp: "enviado" se muestra en el mismo botón (sin aviso abajo)
    const [sentId, setSentId] = useState<string | null>(null)
    const [showAllOrders, setShowAllOrders] = useState(false)
    const [openSearch, setOpenSearch] = useState('')
    // Se puede imprimir: con internet y con la impresión encendida.
    const canPrint = online && printEnabled

    // Limits
    const [limitInfo, setLimitInfo] = useState<LimitResult | null>(null)
    const [showLimitModal, setShowLimitModal] = useState(false)

    // Toast
    const toastApi = useToast()
    const { confirm } = useDialog()
    // Avisos del sistema (mismo componente que el resto de la app).
    const showToast = (message: string, type: 'success' | 'error' = 'success') => {
        if (type === 'error') toastApi.error(message)
        else toastApi.success(message)
    }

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
    const changeAmount = paymentMethod === 'cash'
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
            try {
                // Las consultas son independientes: en paralelo (1 viaje en vez de 4 seguidos).
                const [biz, reg, cats, prods, print, ext] = await withTimeout(Promise.all([
                    supabase.from('businesses').select('operation_mode, kitchen_enabled, name').eq('id', bizId).single(),
                    supabase.from('cash_registers').select('*')
                        .eq('business_id', bizId).eq('branch_id', branchId ?? '').eq('opened_by', uid).eq('status', 'open')
                        .is('deleted_at', null).maybeSingle(),
                    supabase.from('categories').select('*').eq('business_id', bizId).order('position'),
                    supabase.from('products').select('*').eq('business_id', bizId).is('deleted_at', null).order('name'),
                    fetchAutoPrint(),
                    // Extras: si la tabla aún no existe (migración pendiente) la venta sigue sin extras
                    supabase.from('product_extras').select('id, business_id, category_id, name, price, position, active')
                        .eq('business_id', bizId).eq('active', true).is('deleted_at', null).order('position'),
                ]), 12_000)
                const failed = [biz, reg, cats, prods].find(r => r.error)
                if (!failed) {
                    fresh = { business: biz.data, register: reg.data, cats: cats.data || [], prods: prods.data || [], extras: (ext.error ? [] : (ext.data || [])).map(x => ({ ...x, price: Number(x.price) })) as ProductExtra[], agent: print.agentConfigured, printEnabled: print.enabled }
                } else if (isTransientError(failed.error, failed.status)) markOffline()
            } catch {
                markOffline()
            }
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

    // Solo la PRIMERA carga muestra "Cargando...": las recargas por realtime reemplazan la lista
    // sin parpadear ni re-animar las tarjetas.
    const openOrdersLoadedRef = useRef(false)
    /** Lo último del servidor + los cambios hechos aquí que aún no se suben (en orden). */
    const recomputeOpenOrders = useCallback(async () => {
        if (!businessId) return
        const ops = await pendingOps(businessId)
        const next = ops.reduce(applyOpLocal, serverOrdersRef.current || [])
        setOpenOrders(prev => {
            // Las cuentas que no cambiaron conservan su objeto: su tarjeta no se redibuja.
            const old = new Map(prev.map(o => [o.id, o] as const))
            return next.map(o => { const p = old.get(o.id); return p && JSON.stringify(p) === JSON.stringify(o) ? p : o })
        })
    }, [businessId])

    const loadOpenOrders = useCallback(async () => {
        if (!businessId) return
        if (!openOrdersLoadedRef.current) setLoadingOpenOrders(true)
        let server: OpenOrder[] | null = null
        if (isOnline()) {
            try {
                // Órdenes + productos + pagos en UNA consulta (embebidos por la FK order_id).
                const { data, error, status } = await withTimeout(supabase
                    .from('orders')
                    .select('id, folio, table_number, status, total_snapshot, subtotal_snapshot, discount_amount, discount_reason, created_at, service_type, customer_name, customer_phone, dispatched_at, delivery_address, delivery_reference, pay_with, source, wa_changed, wa_changed_at, pickup_point, pickup_notified_at, order_items(id, name_snapshot, quantity, price_snapshot, notes, product_id), payments(id, amount, status, deleted_at)')
                    .eq('business_id', businessId)
                    .eq('branch_id', branchId ?? '')
                    .in('status', OPEN_STATUSES)
                    .is('deleted_at', null)
                    .order('created_at', { ascending: false }), 12_000)
                if (!error && data) server = (data as unknown as ServerOrder[]).map(toLocalOrder)
                else if (isTransientError(error, status)) markOffline()
            } catch {
                markOffline()
            }
        }
        if (server) {
            serverOrdersRef.current = server
            void saveCached(openKey(`${businessId}:${branchKey}`), server)
        } else if (!serverOrdersRef.current) {
            serverOrdersRef.current = (await loadCached<OpenOrder[]>(openKey(`${businessId}:${branchKey}`))) || []
        }
        await recomputeOpenOrders()
        openOrdersLoadedRef.current = true
        setLoadingOpenOrders(false)
    }, [businessId, branchId, branchKey, supabase, recomputeOpenOrders])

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

    // Estado de WhatsApp: al abrir y cada 2 min (si se desconecta, el POS lo avisa).
    useEffect(() => {
        const load = () => fetch('/api/whatsapp/state', { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (d) setWaState({ enabled: !!d.enabled, connected: !!d.connected }) })
            .catch(() => undefined)
        const first = setTimeout(load, 0)
        const t = setInterval(load, 120_000)
        return () => { clearTimeout(first); clearInterval(t) }
    }, [])

    // Búsqueda de clientes frecuentes mientras se escribe el nombre (≥2 letras) o el teléfono (≥4 dígitos).
    useEffect(() => {
        if (!custSearchFor || editingOrderId || !businessId) return
        const raw = custSearchFor === 'name' ? tableNumber.trim() : customerPhone.replace(/\D/g, '')
        const valid = custSearchFor === 'name' ? raw.length >= 2 && !/^(mesa\s*)?#?\d+$/i.test(raw) : raw.length >= 4
        const t = setTimeout(async () => {
            if (!valid) { setCustHits([]); return }
            let hits: CustomerHit[] | null = null
            if (isOnline()) {
                const safe = raw.replace(/[%,()*\\:."']/g, ' ').trim()
                let q = supabase.from('customers')
                    .select('id, name, phone, orders_count, customer_addresses(address, reference, last_used_at)')
                    .eq('business_id', businessId)
                    .order('last_order_at', { ascending: false })
                    .limit(6)
                q = custSearchFor === 'name' ? q.ilike('name', `%${safe}%`) : q.like('phone', `%${safe}%`)
                try {
                    const { data, error } = await withTimeout(q, 6000)
                    if (!error) hits = ((data as unknown) as CustomerHit[]) ?? []
                } catch { /* sin conexión: copia local */ }
            }
            // Sin internet: clientes guardados en el dispositivo
            if (!hits) hits = await searchCustomersLocal(businessId, custSearchFor, raw)
            setCustHits(hits)
        }, 220)
        return () => clearTimeout(t)
    }, [custSearchFor, tableNumber, customerPhone, businessId, editingOrderId, supabase])

    // ¿El teléfono escrito tiene WhatsApp? Se pregunta 0.5 s después de dejar de escribir.
    const typedPhone = normalizePhone(customerPhone)
    const waEnabled = !!waState?.enabled
    useEffect(() => {
        if (!typedPhone || !waEnabled) return
        const t = setTimeout(async () => {
            setWaNumber({ phone: typedPhone, status: 'checking' })
            try {
                const r = await fetch(`/api/whatsapp/state?phone=${typedPhone}`, { cache: 'no-store' })
                const d = r.ok ? await r.json() : null
                if (d && typeof d.connected === 'boolean') setWaState({ enabled: !!d.enabled, connected: d.connected })
                setWaNumber({ phone: typedPhone, status: (d?.number as 'yes' | 'no' | 'unknown') ?? 'unknown' })
            } catch {
                setWaNumber({ phone: typedPhone, status: 'unknown' })
            }
        }, 500)
        return () => clearTimeout(t)
    }, [typedPhone, waEnabled])
    useEffect(() => { if (businessId) loadOpenOrders() }, [businessId, loadOpenOrders])

    // Órdenes que el cliente actualizó por WhatsApp: suenan una vez y se pintan de otro color hasta que el cajero las abre.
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
    const markWaSeen = (order: OpenOrder) => {
        if (!order.wa_changed) return
        if (serverOrdersRef.current) serverOrdersRef.current = serverOrdersRef.current.map(o => (o.id === order.id ? { ...o, wa_changed: false } : o))
        setOpenOrders(prev => prev.map(o => (o.id === order.id ? { ...o, wa_changed: false } : o)))
        void supabase.from('orders').update({ wa_changed: false }).eq('id', order.id).then(() => undefined)
    }

    // ── Realtime ──

    // Mientras se cobra o se decide si imprimir, la lista de cuentas NO se mueve: una recarga a media
    // operación movía las tarjetas bajo el dedo y el toque caía en otra cuenta. Se aplica al cerrar.
    useEffect(() => {
        if (printArmed) return
        const t = setTimeout(() => setPrintArmed(true), 900)
        return () => clearTimeout(t)
    }, [printArmed])
    const busyDialogRef = useRef(false)
    busyDialogRef.current = showPaymentModal || !!printPrompt || showConfirmation
    const reloadPendingRef = useRef(false)
    const scheduleReload = useCallback(() => {
        if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
        reloadTimerRef.current = setTimeout(() => {
            if (busyDialogRef.current) { reloadPendingRef.current = true; return }
            void loadOpenOrders()
        }, 300)
    }, [loadOpenOrders])
    useEffect(() => {
        if (!showPaymentModal && !printPrompt && !showConfirmation && reloadPendingRef.current) {
            reloadPendingRef.current = false
            void loadOpenOrders()
        }
    }, [showPaymentModal, printPrompt, showConfirmation, loadOpenOrders])

    useEffect(() => {
        if (!businessId || !branchId) return
        const channel = supabase
            .channel('pos-open-orders')
            .on('postgres_changes', {
                event: 'INSERT', schema: 'public', table: 'orders',
                filter: `branch_id=eq.${branchId}`,
            }, () => scheduleReload())
            .on('postgres_changes', {
                event: 'UPDATE', schema: 'public', table: 'orders',
                filter: `branch_id=eq.${branchId}`,
            }, () => scheduleReload())
            .on('postgres_changes', {
                event: 'INSERT', schema: 'public', table: 'payments',
                filter: `branch_id=eq.${branchId}`,
            }, () => scheduleReload())
            .subscribe((status) => {
                if (status === 'SUBSCRIBED') setRealtimeStatus('live')
                else if (status === 'CHANNEL_ERROR') setRealtimeStatus('error')
                else setRealtimeStatus('connecting')
            })
        return () => {
            supabase.removeChannel(channel)
            if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
            if (pollingIntervalRef.current) clearInterval(pollingIntervalRef.current)
        }
    }, [businessId, branchId, scheduleReload, supabase])

    // Polling fallback
    useEffect(() => {
        if (realtimeStatus === 'error') {
            pollingIntervalRef.current = setInterval(() => {
                if (busyDialogRef.current) { reloadPendingRef.current = true; return }
                void loadOpenOrders()
            }, 10000)
        } else {
            if (pollingIntervalRef.current) {
                clearInterval(pollingIntervalRef.current)
                pollingIntervalRef.current = null
            }
        }
        return () => {
            if (pollingIntervalRef.current) {
                clearInterval(pollingIntervalRef.current)
                pollingIntervalRef.current = null
            }
        }
    }, [realtimeStatus, loadOpenOrders])

    // SLA timer: force re-render every 60s to update badges
    useEffect(() => {
        slaTimerRef.current = setInterval(() => setSlaTickForceUpdate(t => t + 1), 60000)
        return () => { if (slaTimerRef.current) clearInterval(slaTimerRef.current) }
    }, [])

    // ── Builder actions ──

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

    const resetDeliveryFields = () => {
        setDeliveryAddress(''); setDeliveryReference(''); setPayWith('')
        setSelectedCustomer(null); setCustHits([]); setCustSearchFor(null); setAddrChoice('new')
    }

    /** Elegir un cliente sugerido: llena nombre, teléfono y su dirección más reciente. */
    const pickCustomer = (c: CustomerHit) => {
        setTableNumber(c.name ?? '')
        setCustomerPhone(c.phone ? formatPhone(c.phone) : '')
        setSelectedCustomer(c)
        setCustHits([]); setCustSearchFor(null)
        const addrs = recentAddresses(c)
        if (addrs.length) {
            setAddrChoice(0); setDeliveryAddress(addrs[0].address); setDeliveryReference(addrs[0].reference ?? '')
        } else {
            setAddrChoice('new')
        }
    }

    const chooseAddress = (i: number | 'new') => {
        setAddrChoice(i)
        if (i === 'new') { setDeliveryAddress(''); setDeliveryReference(''); return }
        const a = recentAddresses(selectedCustomer)[i]
        if (a) { setDeliveryAddress(a.address); setDeliveryReference(a.reference ?? '') }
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
        setSelectedCustomer(null); setCustHits([]); setCustSearchFor(null); setAddrChoice('new')
        setDeliveryAddress(r.address); setDeliveryReference(r.reference); setPayWith(r.payWith)
        setShowVoice(false)
        setMobileTab('builder')
    }

    // ── Retomar (select open order) ──

    const handleRetomar = async (order: OpenOrder) => {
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
        setSelectedCustomer(null); setCustHits([]); setCustSearchFor(null); setAddrChoice('new')
        setOrderItems([]) // New items to add start empty
        setPayingOpenOrderId(null)
        setMobileTab('builder')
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
        const r = await commit({ kind: 'details', orderId: editingOrder.id, patch: editDraft.patch })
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
                const d = await commit({ kind: 'details', orderId: editingOrderId, patch: editDraft.patch })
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
        // Teléfono: Productos → Orden → (enviar) → Abiertas, donde ya aparece la orden.
        setMobileTab('open-orders')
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

        // Check if already fully paid
        const orderTotal = order.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0)
        if (paidSoFar >= orderTotal) {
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
            const received = parseFloat(cashReceived) || 0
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
            const orderTotal = order.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0)

            // Solo se cobra lo que falta
            const remaining = round2(orderTotal - alreadyPaidAmount)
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

    // ── Render ──

    // Acciones de las tarjetas: funciones estables que llaman a la versión más reciente de cada
    // manejador (así las tarjetas memoizadas no se redibujan por cada cambio de la pantalla).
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

    if (loading) return <div className="p-lg">Cargando...</div>

    if (noOfflineData) {
        return (
            <div className="flex flex-col items-center justify-center" style={{ height: 'calc(100vh - 100px)', padding: 'var(--space-4)' }}>
                <div className="card text-center" style={{ maxWidth: 420 }}>
                    <h2 className="text-xl font-bold mb-md">Sin conexión</h2>
                    <p className="text-muted mb-md">Para usar el punto de venta sin internet, ábrelo una vez con conexión en este dispositivo. Después funciona aunque se vaya el internet.</p>
                    <button type="button" className="btn btn-primary btn-lg" onClick={() => loadData()}>Reintentar</button>
                </div>
            </div>
        )
    }

    if (!cashRegister) {
        return (
            <>
                {/* Aunque no haya turno, los pedidos de WhatsApp avisan (se pueden aceptar y cobrar al abrir turno) */}
                {businessId && <WaOrderInbox supabase={supabase} businessId={businessId} branchId={branchId} pickupPoints={pickupPoints} onAccepted={loadOpenOrders} />}
                <div className="flex flex-col items-center justify-center" style={{ height: 'calc(100vh - 100px)' }}>
                    <div className="card text-center" style={{ maxWidth: 400 }}>
                        <h2 className="text-xl font-bold mb-md">Sin turno abierto</h2>
                        <p className="text-muted mb-md">Debes abrir tu turno de caja para poder cobrar</p>
                        <a href="/dashboard/cash" className="btn btn-primary btn-lg">Ir a Caja</a>
                    </div>
                </div>
            </>
        )
    }

    // Abiertas: filtro por nombre/mesa, folio o teléfono (el campo solo se muestra en teléfono)
    const openQuery = normalizeSearch(openSearch.trim())
    const openShown = openQuery
        ? openOrders.filter(o => normalizeSearch(`${o.table_number ?? ''} ${o.folio ?? ''} ${o.customer_name ?? ''} ${o.customer_phone ?? ''}`).includes(openQuery))
        : openOrders

    // ── Payment total for open order
    const payingOrder = payingOpenOrderId ? openOrders.find(o => o.id === payingOpenOrderId) : null
    const payingTotal = payingOrder
        ? payingOrder.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0) - alreadyPaidAmount : total

    return (
        <div className="pos-layout-v2">
            <SyncStatus online={online} variant="float" />
            {businessId && <WaOrderInbox supabase={supabase} businessId={businessId} branchId={branchId} pickupPoints={pickupPoints} onAccepted={loadOpenOrders} />}
            <Modal open={!!pickupOrder} onClose={() => setPickupOrder(null)} title="¿Dónde va a recoger?"
                description={pickupOrder ? `Le llega por WhatsApp a ${pickupOrder.customer_name || formatPhone(pickupOrder.customer_phone)}.` : undefined} size="sm">
                <div className="wa-pick-list">
                    {pickupPoints.map(p => (
                        <button key={p.id} type="button" className="wa-pick" disabled={pickupSending !== null}
                            onClick={() => pickupOrder && sendPickup(pickupOrder, p.id)}>
                            <span className="wa-pick__name">{p.name}</span>
                            {p.description && <span className="wa-pick__desc">{p.description}</span>}
                            {pickupSending === p.id && <span className="wa-pick__desc">Enviando…</span>}
                        </button>
                    ))}
                </div>
            </Modal>
            {/* ═══ LEFT: Catalog ═══ */}
            <div className={`pos-products ${mobileTab === 'catalog' ? 'pos-tab-active' : ''}`}>
                <div className="pos-catalog-head">
                    <SearchInput
                        value={productSearch}
                        onChange={setProductSearch}
                        placeholder="Buscar producto"
                        label="Buscar producto"
                        inputRef={searchRef}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && searchTerm && filteredProducts.length > 0) {
                                e.preventDefault()
                                quickAddProduct(filteredProducts[0])
                            } else if (e.key === 'Escape') {
                                if (productSearch) setProductSearch('')
                                else (e.target as HTMLInputElement).blur()
                            }
                        }}
                    />
                    {!editingOrderId && (
                        <button type="button" className="pos-voice-catalog" onClick={() => setShowVoice(true)} aria-label="Dictar pedido" title="Dictar pedido">
                            <Icon name="mic" size={20} />
                            <span>Dictar</span>
                        </button>
                    )}
                    {!searchTerm && categories.length > 0 && (
                        <div className="pos-cat-chips" role="group" aria-label="Categorías">
                            <button type="button" className="ui-chip" aria-pressed={!selectedCategory} onClick={() => setSelectedCategory(null)}>
                                Todo <span className="ui-chip__count">{products.length}</span>
                            </button>
                            {categories.map(cat => (
                                <button key={cat.id} type="button" className="ui-chip" aria-pressed={selectedCategory === cat.id} onClick={() => setSelectedCategory(cat.id)}>
                                    {cat.name}
                                    <span className="ui-chip__count">{products.filter(p => p.category_id === cat.id).length}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    {searchTerm && (
                        <div className="pos-search-meta" aria-live="polite">
                            {filteredProducts.length === 0
                                ? 'Sin resultados'
                                : `${filteredProducts.length} ${filteredProducts.length === 1 ? 'producto' : 'productos'} · Enter agrega el primero`}
                        </div>
                    )}
                </div>
                <div className="pos-products-scroll">
                    {products.length === 0 ? (
                        <div className="ui-state ui-state--compact">
                            <div className="ui-state__icon"><Icon name="book" size={40} strokeWidth={1.5} /></div>
                            <div className="ui-state__title">Aún no hay productos</div>
                            <p className="ui-state__description">Agrega productos en Menú para empezar a vender.</p>
                        </div>
                    ) : filteredProducts.length === 0 ? (
                        <div className="ui-state ui-state--compact">
                            <div className="ui-state__icon"><Icon name="search" size={40} strokeWidth={1.5} /></div>
                            <div className="ui-state__title">{searchTerm ? 'Sin coincidencias' : 'Categoría vacía'}</div>
                            <p className="ui-state__description">{searchTerm ? `No hay productos que coincidan con “${productSearch}”.` : 'No hay productos en esta categoría.'}</p>
                        </div>
                    ) : (
                        <div className="pos-product-grid">
                            {filteredProducts.map(product => (
                                <ProductTile key={product.id} product={product} inOrder={qtyInOrder.get(product.id) || 0}
                                    onAdd={quickAddProduct} onMore={openCustomizeModal} />
                            ))}
                        </div>
                    )}
                </div>

                {/* Teléfono: resumen fijo para pasar a la orden sin buscar la pestaña */}
                {(itemCount > 0 || editingOrderId) && (
                    <button type="button" className="pos-cart-bar" onClick={() => setMobileTab('builder')}>
                        <span className="pos-cart-bar__count" aria-hidden="true">{itemCount}</span>
                        <span className="pos-cart-bar__label">
                            {editingOrderId ? `Ver ${editingOrderLabel}` : 'Ver orden'}
                            <span className="pos-cart-bar__sub">
                                {itemCount === 0 ? 'Sin productos nuevos' : `${itemCount} producto${itemCount === 1 ? '' : 's'}`}
                            </span>
                        </span>
                        <span className="pos-cart-bar__total tabular">${total.toFixed(2)}</span>
                        <Icon name="chevronRight" size={20} />
                    </button>
                )}
            </div>

            {/* ═══ CENTER: Order Builder ═══ */}
            <div className={`pos-order-panel ${mobileTab === 'builder' ? 'pos-tab-active' : ''}`}>
                <button type="button" className="pos-back-to-catalog" onClick={() => setMobileTab('catalog')}>
                    <Icon name="chevronLeft" size={20} />
                    Agregar productos
                </button>
                <div className="pos-order-header">
                    {/* Fila 1: estado + acciones */}
                    <div className="pos-order-header-top">
                        {editingOrderId ? (
                            <span className="pos-builder-status status-editing">
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                                <span className="pos-builder-status-text">Editando: {editingOrderLabel}</span>
                            </span>
                        ) : (
                            <span className="pos-builder-status status-new">Nueva orden</span>
                        )}
                        <div className="pos-order-header-actions">
                            {!editingOrderId && (
                                <button type="button" className="pos-voice-btn" onClick={() => setShowVoice(true)} title="Dictar el pedido por voz">
                                    <Icon name="mic" size={18} />
                                    <span>Dictar</span>
                                </button>
                            )}
                            {editingOrderId && (
                                <button className="pos-builder-exit-btn"
                                    onClick={cancelEditingOrder}>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                                    <span>Salir</span>
                                </button>
                            )}
                            {orderItems.length > 0 && !editingOrderId && (
                                <button className="pos-builder-clear-btn"
                                    onClick={() => setOrderItems([])}>Limpiar</button>
                            )}
                        </div>
                    </div>

                    {/* Fila 2: cliente + WhatsApp */}
                    <div className="pos-order-fields">
                        {!payingOpenOrderId && (
                            <input
                                type="text" className="pos-builder-table-input"
                                placeholder={kitchenEnabled ? 'Mesa / nombre...' : 'Cliente / cuenta...'}
                                autoComplete="off"
                                value={tableNumber}
                                onChange={e => {
                                    setTableNumber(e.target.value); setCustSearchFor('name')
                                    if (selectedCustomer && e.target.value !== (selectedCustomer.name ?? '')) setSelectedCustomer(null)
                                }}
                                onFocus={() => setCustSearchFor('name')}
                                onBlur={() => setTimeout(() => setCustSearchFor(s => (s === 'name' ? null : s)), 250)}
                            />
                        )}
                        {!payingOpenOrderId && (
                            <input
                                {...PHONE_KEYPAD_PROPS} maxLength={15} autoComplete="off"
                                className="pos-builder-table-input"
                                placeholder="WhatsApp (opcional)"
                                title="Si pones el teléfono del cliente, le llega el resumen y el aviso de su pedido por WhatsApp"
                                aria-label="Teléfono del cliente para WhatsApp (opcional)"
                                value={customerPhone}
                                onFocus={() => setCustSearchFor('phone')}
                                onBlur={() => setTimeout(() => setCustSearchFor(s => (s === 'phone' ? null : s)), 250)}
                                onChange={e => {
                                    const digits = phoneDigits(e.target.value)
                                    setCustomerPhone(digits); setCustSearchFor('phone')
                                    if (selectedCustomer && normalizePhone(digits) !== selectedCustomer.phone) setSelectedCustomer(null)
                                }}
                                style={customerPhone.trim() && !normalizePhone(customerPhone)
                                    ? { borderColor: 'var(--color-warning)' }
                                    : normalizePhone(customerPhone) ? { borderColor: 'var(--color-success)' } : undefined}
                            />
                        )}
                    </div>

                    {/* Clientes frecuentes sugeridos mientras se escribe el nombre o el teléfono */}
                    {!editingOrderId && custSearchFor && custHits.length > 0 && (
                        <div className="pos-cust-suggest" role="listbox" aria-label="Clientes que coinciden">
                            {custHits.map(c => {
                                const last = recentAddresses(c)[0]
                                return (
                                    <button key={c.id} type="button" className="pos-cust-item" role="option" aria-selected={false}
                                        onMouseDown={e => e.preventDefault()}
                                        onClick={() => pickCustomer(c)}>
                                        <span className="pos-cust-name">{c.name || 'Sin nombre'}</span>
                                        <span className="pos-cust-meta">
                                            {c.phone ? formatPhone(c.phone) : 'sin teléfono'} · {c.orders_count} {c.orders_count === 1 ? 'pedido' : 'pedidos'}
                                        </span>
                                        {last && <span className="pos-cust-addr"><Icon name="pin" size={16} className="pos-inline-icon" /> {last.address}</span>}
                                    </button>
                                )
                            })}
                        </div>
                    )}
                    {!editingOrderId && selectedCustomer && (
                        <div className="pos-wa-hint ok">
                            <span><Icon name="user" size={16} className="pos-inline-icon" /> Cliente frecuente · {selectedCustomer.orders_count} {selectedCustomer.orders_count === 1 ? 'pedido anterior' : 'pedidos anteriores'}</span>
                        </div>
                    )}

                    {/* WhatsApp: número sin WhatsApp (probable error de dedo) o sesión desconectada */}
                    {waState?.enabled && !waState.connected && (
                        <div className="pos-wa-hint warn">
                            <span><Icon name="alert" size={16} className="pos-inline-icon" /> WhatsApp desconectado: los avisos a clientes esperan hasta reconectarlo.</span>
                            {ctxRole === 'OWNER' && <a href="/dashboard/settings/whatsapp">Reconectar</a>}
                        </div>
                    )}
                    {typedPhone && waNumber && waNumber.phone === typedPhone && waNumber.status !== 'unknown' && (
                        <div className={`pos-wa-hint ${waNumber.status === 'yes' ? 'ok' : waNumber.status === 'no' ? 'bad' : ''}`}>
                            <span>
                                {waNumber.status === 'checking' && 'Revisando si el número tiene WhatsApp…'}
                                {waNumber.status === 'yes' && <><Icon name="check" size={16} className="pos-inline-icon" /> Tiene WhatsApp: le llegarán los avisos del pedido</>}
                                {waNumber.status === 'no' && <><Icon name="alert" size={16} className="pos-inline-icon" /> {formatPhone(typedPhone)} no tiene WhatsApp. Revisa el número (no le llegarán avisos)</>}
                            </span>
                        </div>
                    )}

                    {/* Fila 3: tipo de servicio (también al retomar una orden: se puede corregir) */}
                    {!payingOpenOrderId && (
                            <div className="pos-service-toggle">
                                {dineInEnabled && (
                                <button
                                    className={`pos-service-btn ${serviceType === 'dine_in' ? 'active' : ''}`}
                                    onClick={() => setServiceType('dine_in')}>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11l19-9-9 19-2-8-8-2z" /></svg>
                                    <span>Aquí</span>
                                </button>
                                )}
                                <button
                                    className={`pos-service-btn ${serviceType === 'takeaway' ? 'active' : ''}`}
                                    onClick={() => setServiceType('takeaway')}>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" /><line x1="3" y1="6" x2="21" y2="6" /><path d="M16 10a4 4 0 0 1-8 0" /></svg>
                                    <span>Llevar</span>
                                </button>
                                <button
                                    className={`pos-service-btn ${serviceType === 'delivery' ? 'active' : ''}`}
                                    onClick={() => setServiceType('delivery')}>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></svg>
                                    <span>Domicilio</span>
                                </button>
                            </div>
                    )}

                    {/* Fila 4: pedido a domicilio: dirección y con cuánto paga (para llevar cambio) */}
                    {!payingOpenOrderId && serviceType === 'delivery' && (() => {
                        const pay = Number(payWith.replace(/[$,\s]/g, ''))
                        const hasPay = payWith.trim() !== '' && Number.isFinite(pay) && pay > 0
                        // Al retomar, el cambio se calcula sobre toda la cuenta (lo que ya tenía + lo nuevo).
                        const payBase = editingOrderId ? editingOrderItems.reduce((sum, i) => sum + i.price_snapshot * i.quantity, 0) + total : total
                        const change = hasPay ? pay - payBase : 0
                        return (
                            <div className="pos-delivery-box">
                                {/* Cliente frecuente: elegir una de sus direcciones guardadas o escribir otra */}
                                {serviceType === 'delivery' && recentAddresses(selectedCustomer).length > 0 && (
                                    <div className="pos-addr-choices" role="radiogroup" aria-label="Dirección de entrega">
                                        {/* Las 2 más recientes (y la elegida en "Ver más", si es otra) */}
                                        {recentAddresses(selectedCustomer).map((a, i) => ({ a, i }))
                                            .filter(({ i }) => i < VISIBLE_ADDRESSES || i === addrChoice)
                                            .map(({ a, i }) => (
                                                <button key={`${i}-${a.address}`} type="button" role="radio" aria-checked={addrChoice === i}
                                                    className={`pos-addr-choice ${addrChoice === i ? 'active' : ''}`}
                                                    onClick={() => chooseAddress(i)}>
                                                    <span className="pos-addr-main"><Icon name="pin" size={16} className="pos-inline-icon" /> {a.address}{i === 0 ? ' (última)' : ''}</span>
                                                    {a.reference && <span className="pos-addr-ref">{a.reference}</span>}
                                                </button>
                                            ))}
                                        {recentAddresses(selectedCustomer).length > VISIBLE_ADDRESSES && (
                                            <button type="button" className="pos-addr-choice pos-addr-more" onClick={() => setShowAllAddresses(true)}>
                                                <span className="pos-addr-main">Ver todas sus direcciones ({recentAddresses(selectedCustomer).length})</span>
                                            </button>
                                        )}
                                        <button type="button" role="radio" aria-checked={addrChoice === 'new'}
                                            className={`pos-addr-choice pos-addr-new ${addrChoice === 'new' ? 'active' : ''}`}
                                            onClick={() => chooseAddress('new')}>
                                            <span className="pos-addr-main">+ Otra dirección</span>
                                        </button>
                                    </div>
                                )}
                                {serviceType === 'delivery' && (recentAddresses(selectedCustomer).length === 0 || addrChoice === 'new') && (
                                    <>
                                        <input type="text" className="pos-builder-table-input pos-delivery-wide"
                                            placeholder="Dirección de entrega (opcional)" aria-label="Dirección de entrega"
                                            autoComplete="off" value={deliveryAddress}
                                            onChange={e => setDeliveryAddress(e.target.value)} />
                                        <input type="text" className="pos-builder-table-input pos-delivery-wide"
                                            placeholder="Referencia: casa azul, portón negro… (opcional)" aria-label="Referencia para el repartidor"
                                            autoComplete="off" value={deliveryReference}
                                            onChange={e => setDeliveryReference(e.target.value)} />
                                    </>
                                )}
                                <div className="pos-delivery-pay">
                                    <label className="pos-delivery-pay-label" htmlFor="pos-pay-with">Paga con $</label>
                                    <input id="pos-pay-with" type="text" inputMode="decimal" className="pos-builder-table-input"
                                        placeholder="500" autoComplete="off" value={payWith}
                                        onChange={e => setPayWith(e.target.value)} />
                                    <span className={`pos-delivery-change ${hasPay ? (change >= 0 ? 'ok' : 'short') : ''}`}>
                                        {!hasPay ? 'Para llevar cambio'
                                            : payBase <= 0 ? 'Agrega productos'
                                                : change >= 0 ? `Cambio: $${change.toFixed(2)}`
                                                    : `Faltan: $${Math.abs(change).toFixed(2)}`}
                                    </span>
                                </div>
                            </div>
                        )
                    })()}

                    {editingOrderId && !payingOpenOrderId && editingDetailsChanged && (
                        <Button variant="primary" block onClick={handleSaveOrderDetails} loading={processing}>
                            Guardar cambios del pedido
                        </Button>
                    )}
                </div>

                {/* Existing items (when editing) */}
                <div className="pos-order-items">
                    {editingOrderId && editingOrderItems.length > 0 && (
                        <div style={{ marginBottom: 'var(--spacing-sm)', paddingBottom: 'var(--spacing-sm)', borderBottom: '2px dashed var(--border-color)' }}>
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: 4, fontWeight: 600 }}>ITEMS EN ORDEN</div>
                            {editingOrderItems.map((item, idx) => (
                                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                                    <span>{item.quantity}x {item.name_snapshot}</span>
                                    <span>${(item.price_snapshot * item.quantity).toFixed(2)}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* New items being added */}
                    {orderItems.length === 0 && !editingOrderId ? (
                        <p className="text-muted text-center">Toca un producto para agregar</p>
                    ) : orderItems.length === 0 && editingOrderId ? (
                        <p className="text-muted text-center" style={{ fontSize: '0.8rem' }}>Agrega productos nuevos a esta orden</p>
                    ) : (
                        <>
                            {editingOrderId && orderItems.length > 0 && (
                                <div style={{ fontSize: '0.7rem', color: 'var(--color-primary)', marginBottom: 4, fontWeight: 600 }}>+ NUEVOS</div>
                            )}
                            {orderItems.map(item => (
                                <div key={item.lineId} className="order-item">
                                    <div className="order-item-info">
                                        <div className="order-item-name">{item.product.name}</div>
                                        {composeNotes(item) && <div className="order-item-notes">{composeNotes(item)}</div>}
                                        <div className="order-item-price">${(unitPrice(item) * item.quantity).toFixed(2)}</div>
                                    </div>
                                    <button type="button" className="pos-line-edit" onClick={() => openLineEditor(item)}
                                        aria-label={`Editar ${item.product.name}: cantidad, notas o quitar`}>
                                        <Icon name="edit" size={18} />
                                    </button>
                                    <div className="order-item-qty">
                                        <button className="btn btn-icon btn-secondary" onClick={() => updateQuantity(item.lineId, -1)}>−</button>
                                        <span>{item.quantity}</span>
                                        <button className="btn btn-icon btn-secondary" onClick={() => updateQuantity(item.lineId, 1)}>+</button>
                                    </div>
                                </div>
                            ))}
                        </>
                    )}
                </div>

                <div className="pos-order-footer">
                    <div className="pos-total-section">
                        <div className="pos-total-row pos-total-items">
                            <span>{(() => { const n = editingOrderId ? editingOrderItems.length + orderItems.length : orderItems.length; return `${n} ${n === 1 ? 'producto' : 'productos'}` })()}</span>
                        </div>
                        <div className="pos-total-row pos-total-amount">
                            <span className="pos-total-label">TOTAL</span>
                            <span className="pos-total-value">
                                ${editingOrderId
                                    ? (editingOrderItems.reduce((s, i) => s + i.price_snapshot * i.quantity, 0) + subtotal).toFixed(2)
                                    : subtotal.toFixed(2)
                                }
                            </span>
                        </div>
                    </div>
                    <div className="pos-footer-buttons">
                        <button className="pos-action-btn pos-action-kitchen"
                            disabled={orderItems.length === 0 || processing}
                            onClick={handleSendToKitchen}>
                            <span className="pos-action-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a4 4 0 0 0-4 4c0 2 1.5 3 3 4.5S12 13 12 14" /><path d="M12 14c0-1 .5-2 1-2.5S16 8 16 6a4 4 0 0 0-4-4" /><path d="M2 18h20l-2 4H4l-2-4z" /></svg></span>
                            <span className="pos-action-text">
                                {kitchenEnabled
                                    ? (editingOrderId ? 'Actualizar orden' : 'Enviar a cocina')
                                    : (editingOrderId ? 'Actualizar cuenta' : 'Guardar cuenta')}
                            </span>
                        </button>
                        {!editingOrderId ? (
                            <button className="pos-action-btn pos-action-pay"
                                disabled={orderItems.length === 0}
                                onClick={() => setShowPaymentModal(true)}>
                                <span className="pos-action-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg></span>
                                <span className="pos-action-text">Cobrar directo</span>
                            </button>
                        ) : (
                            <button className="pos-action-btn pos-action-pay"
                                onClick={() => handleOpenPaymentForOrder(openOrders.find(o => o.id === editingOrderId)!)}>
                                <span className="pos-action-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg></span>
                                <span className="pos-action-text">Cobrar</span>
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* ═══ RIGHT: Open Orders Sidebar ═══ */}
            <div className={`pos-open-sidebar ${mobileTab === 'open-orders' ? 'pos-tab-active' : ''}`}>
                <div className="pos-sidebar-header">
                    <div className="pos-sidebar-title">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                        </svg>
                        <span>{kitchenEnabled ? 'Órdenes abiertas' : 'Cuentas abiertas'}</span>
                        {openOrders.length > 0 && <span className="pos-sidebar-count">{openOrders.length}</span>}
                        <div className="pos-rt-dot" style={{
                            backgroundColor: realtimeStatus === 'live' ? 'var(--success)' : realtimeStatus === 'connecting' ? 'var(--warning)' : 'var(--danger)',
                            boxShadow: `0 0 4px ${realtimeStatus === 'live' ? 'var(--success)' : realtimeStatus === 'connecting' ? 'var(--warning)' : 'var(--danger)'}`
                        }} title={realtimeStatus === 'live' ? 'En vivo' : realtimeStatus === 'connecting' ? 'Conectando...' : 'Polling'} />
                        {branchCount > 1 && branch && <Badge tone="neutral">{branch.name}</Badge>}
                        {canTogglePrint && (
                            <button type="button"
                                className={`pos-print-toggle ${canPrint ? 'is-on' : 'is-off'}`}
                                onClick={togglePrinting}
                                disabled={togglingPrint}
                                aria-pressed={printEnabled}
                                title={!online ? 'Sin internet no hay impresión'
                                    : printEnabled ? 'Impresión encendida: toca para apagarla' : 'Impresión apagada: toca para prenderla'}>
                                <Icon name="printer" size={16} />
                                <span>{!online ? 'Sin impresión' : printEnabled ? 'Imprimir: Sí' : 'Imprimir: No'}</span>
                            </button>
                        )}
                        <SyncStatus online={online} variant="inline" />
                    </div>
                </div>

                {openOrders.length > 0 && (
                    <div className="pos-open-search">
                        <SearchInput value={openSearch} onChange={setOpenSearch} placeholder="Buscar cuenta, folio o teléfono"
                            label="Buscar entre las cuentas abiertas" />
                    </div>
                )}

                <div className="pos-sidebar-body">
                    {loadingOpenOrders ? (
                        <p className="text-muted text-center" style={{ padding: 'var(--spacing-lg)' }}>Cargando...</p>
                    ) : openOrders.length === 0 ? (
                        <div className="pos-sidebar-empty">
                            <div className="pos-sidebar-empty-icon"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" ry="1" /></svg></div>
                            <div className="pos-sidebar-empty-title">{kitchenEnabled ? 'No hay órdenes abiertas' : 'No hay cuentas abiertas'}</div>
                            <div className="pos-sidebar-empty-tip">
                                {kitchenEnabled
                                    ? 'Las órdenes aparecen aquí cuando las envías a cocina o las guardas abiertas.'
                                    : 'Las cuentas aparecen aquí cuando las guardas sin cobrar o las dejas abiertas.'}
                            </div>
                        </div>
                    ) : openShown.length === 0 ? (
                        <div className="pos-sidebar-empty">
                            <div className="pos-sidebar-empty-title">Sin resultados</div>
                            <div className="pos-sidebar-empty-tip">Ninguna cuenta abierta coincide con «{openSearch.trim()}».</div>
                        </div>
                    ) : (
                        (showAllOrders || openQuery ? openShown : openShown.slice(0, VISIBLE_ORDERS)).map(order => (
                            <OpenOrderCard key={order.id} order={order} selected={editingOrderId === order.id} tick={slaTick}
                                operationMode={operationMode} waEnabled={!!waState?.enabled}
                                resending={resendingId === order.id} sent={sentId === order.id}
                                processing={processing} canPrint={canPrint} pickupAsk={pickupPoints.length > 0} actions={cardActions} />
                        ))
                    )}
                    {/* Muchas cuentas abiertas: se dibujan las más recientes (el iPad antiguo se pone lento con decenas) */}
                    {!loadingOpenOrders && !showAllOrders && !openQuery && openOrders.length > VISIBLE_ORDERS && (
                        <button type="button" className="pos-orders-more" onClick={() => setShowAllOrders(true)}>
                            Ver las {openOrders.length - VISIBLE_ORDERS} restantes
                        </button>
                    )}
                </div>
            </div>

            {/* ═══ Mobile Tabs ═══ */}
            <div className="pos-tabs-mobile">
                <button className={`pos-tab ${mobileTab === 'catalog' ? 'active' : ''}`} onClick={() => setMobileTab('catalog')}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></svg>
                    Productos
                </button>
                <button className={`pos-tab ${mobileTab === 'builder' ? 'active' : ''}`} onClick={() => setMobileTab('builder')}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                    Orden
                    {itemCount > 0 && <span className="pos-tab-badge">{itemCount}</span>}
                </button>
                <button className={`pos-tab ${mobileTab === 'open-orders' ? 'active' : ''}`} onClick={() => setMobileTab('open-orders')}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
                    Abiertas
                    {openOrders.length > 0 && <span className="pos-tab-badge amber">{openOrders.length}</span>}
                </button>
            </div >

            {/* ═══ Modals ═══ */}

            {/* Customize product */}
            <Modal
                open={showCustomizeModal && !!customizingProduct}
                onClose={() => setShowCustomizeModal(false)}
                title={customizingProduct?.name}
                description={customizingProduct ? `$${customizingProduct.price.toFixed(2)} c/u` : undefined}
                size="sm"
                footer={customizingProduct && (
                    <Button variant="primary" size="lg" block onClick={confirmAddProduct}>
                        Agregar · ${((customizingProduct.price + extrasFor(customizingProduct).filter(e => customExtraIds.includes(e.id)).reduce((s, e) => s + e.price, 0)) * customQuantity).toFixed(2)}
                    </Button>
                )}
            >
                {customizingProduct && (
                    <form className="ui-form" onSubmit={(e) => { e.preventDefault(); confirmAddProduct() }}>
                        <div className="pos-customize-qty">
                            <span>Cantidad</span>
                            <QuantityControl
                                size="lg"
                                value={customQuantity}
                                min={1}
                                onDecrement={() => setCustomQuantity(Math.max(1, customQuantity - 1))}
                                onIncrement={() => setCustomQuantity(customQuantity + 1)}
                            />
                        </div>
                        {extrasFor(customizingProduct).length > 0 && (
                            <FormField label="Extras" htmlFor="pos-extra-0">
                                {extrasFor(customizingProduct).map((e, idx) => (
                                    <Checkbox key={e.id} id={`pos-extra-${idx}`} label={e.name}
                                        description={e.price > 0 ? `+$${e.price.toFixed(2)}` : 'Sin costo'}
                                        checked={customExtraIds.includes(e.id)}
                                        onChange={(on) => setCustomExtraIds(on ? [...customExtraIds, e.id] : customExtraIds.filter(x => x !== e.id))} />
                                ))}
                            </FormField>
                        )}
                        <FormField label="Notas para cocina" htmlFor="pos-custom-notes" optional>
                            <Input id="pos-custom-notes" placeholder="Ej. sin cebolla, extra queso" value={customNotes} onChange={e => setCustomNotes(e.target.value)} autoComplete="off" data-autofocus />
                        </FormField>
                        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                    </form>
                )}
            </Modal>

            {/* Editar una línea de la orden (hoja inferior en teléfono) */}
            <Modal
                open={!!lineEdit && !!lineBeingEdited}
                onClose={() => setLineEdit(null)}
                title={lineBeingEdited?.product.name}
                description={lineBeingEdited && lineEdit ? (() => {
                    const unit = lineBeingEdited.product.price + lineEdit.extraIds.reduce((s, id) => s + (extrasFor(lineBeingEdited.product).find(e => e.id === id)?.price ?? (lineBeingEdited.extras || []).find(e => e.id === id)?.price ?? 0), 0)
                    return `$${(unit * Math.max(1, lineEdit.quantity)).toFixed(2)} · $${unit.toFixed(2)} c/u`
                })() : undefined}
                size="sm"
                footer={(
                    <Button variant="primary" size="lg" block onClick={saveLineEdit}>Listo</Button>
                )}
            >
                {lineEdit && lineBeingEdited && (
                    <form className="ui-form" onSubmit={(e) => { e.preventDefault(); saveLineEdit() }}>
                        <div className="pos-customize-qty">
                            <span>Cantidad</span>
                            <QuantityControl
                                size="lg"
                                value={lineEdit.quantity}
                                min={1}
                                onDecrement={() => setLineEdit({ ...lineEdit, quantity: Math.max(1, lineEdit.quantity - 1) })}
                                onIncrement={() => setLineEdit({ ...lineEdit, quantity: lineEdit.quantity + 1 })}
                            />
                        </div>
                        {extrasFor(lineBeingEdited.product).length > 0 && (
                            <FormField label="Extras" htmlFor="pos-line-extra-0">
                                {extrasFor(lineBeingEdited.product).map((e, idx) => (
                                    <Checkbox key={e.id} id={`pos-line-extra-${idx}`} label={e.name}
                                        description={e.price > 0 ? `+$${e.price.toFixed(2)}` : 'Sin costo'}
                                        checked={lineEdit.extraIds.includes(e.id)}
                                        onChange={(on) => setLineEdit({ ...lineEdit, extraIds: on ? [...lineEdit.extraIds, e.id] : lineEdit.extraIds.filter(x => x !== e.id) })} />
                                ))}
                            </FormField>
                        )}
                        <FormField label="Notas para cocina" htmlFor="pos-line-notes" optional>
                            <Input id="pos-line-notes" placeholder="Ej. sin cebolla, extra queso" value={lineEdit.notes}
                                onChange={e => setLineEdit({ ...lineEdit, notes: e.target.value })} autoComplete="off" />
                        </FormField>
                        {lineBeingEdited.quantity > 1 && (
                            <Button type="button" variant="tinted" block onClick={splitLineEdit}>
                                Separar 1 para modificarla sola
                            </Button>
                        )}
                        <Button type="button" variant="danger-tinted" block onClick={removeLineEdit}>
                            Quitar de la orden
                        </Button>
                        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                    </form>
                )}
            </Modal>

            {/* Payment modal */}
            {
                showPaymentModal && (
                    <div className="modal-overlay pay-overlay" onClick={() => { setShowPaymentModal(false); setPayingOpenOrderId(null) }}>
                        <div className="pay-modal" onClick={e => e.stopPropagation()}>
                            {/* Encabezado: monto a cobrar */}
                            <div className="pay-header">
                                <div className="pay-header-info">
                                    <div className="pay-header-label">{alreadyPaidAmount > 0 ? 'Restante a cobrar' : 'Total a cobrar'}</div>
                                    <div className="pay-header-amount">${payingTotal.toFixed(2)}</div>
                                    {(payingOrder || alreadyPaidAmount > 0) && (
                                        <div className="pay-header-meta">
                                            {payingOrder && <span>Orden {payingOrder.table_number || payingOrder.folio}</span>}
                                            {payingOrder && alreadyPaidAmount > 0 && (
                                                <span>Total ${(payingTotal + alreadyPaidAmount).toFixed(2)} · Ya pagado ${alreadyPaidAmount.toFixed(2)}</span>
                                            )}
                                        </div>
                                    )}
                                </div>
                                <button className="pay-close" aria-label="Cerrar" onClick={() => { setShowPaymentModal(false); setPayingOpenOrderId(null) }}>
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                                    </svg>
                                </button>
                            </div>

                            <div className="pay-body">
                                {/* Columna izquierda: servicio, método, descuento */}
                                <div className="pay-col">
                                    {!payingOpenOrderId && (
                                        <div className="pay-section">
                                            <div className="pay-section-title">Tipo de servicio</div>
                                            <div className="pay-segment">
                                                {dineInEnabled && <button className={`pay-segment-btn ${serviceType === 'dine_in' ? 'active' : ''}`} onClick={() => setServiceType('dine_in')}>En local</button>}
                                                <button className={`pay-segment-btn ${serviceType === 'takeaway' ? 'active' : ''}`} onClick={() => setServiceType('takeaway')}>Para llevar</button>
                                                <button className={`pay-segment-btn ${serviceType === 'delivery' ? 'active' : ''}`} onClick={() => setServiceType('delivery')}>Domicilio</button>
                                            </div>
                                        </div>
                                    )}

                                    <div className="pay-section">
                                        <div className="pay-section-title">Método de pago</div>
                                        <div className="pay-methods">
                                            <button className={`pay-method ${paymentMethod === 'cash' ? 'active' : ''}`} onClick={() => setPaymentMethod('cash')}>
                                                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M6 12h.01M18 12h.01" /></svg>
                                                <span>Efectivo</span>
                                            </button>
                                            <button className={`pay-method ${paymentMethod === 'card' ? 'active' : ''}`} onClick={() => setPaymentMethod('card')}>
                                                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>
                                                <span>Tarjeta</span>
                                            </button>
                                            <button className={`pay-method ${paymentMethod === 'transfer' ? 'active' : ''}`} onClick={() => setPaymentMethod('transfer')}>
                                                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M7 7h13l-4-4" /><path d="M17 17H4l4 4" /></svg>
                                                <span>Transferencia</span>
                                            </button>
                                        </div>
                                    </div>

                                    {!payingOpenOrderId && (
                                        <div className={`pay-discount ${showDiscountSection ? 'open' : ''}`}>
                                            <button className="pay-discount-toggle" onClick={() => setShowDiscountSection(!showDiscountSection)}>
                                                <span>{discountAmount > 0 ? `Descuento: -$${discountAmount.toFixed(2)}` : 'Agregar descuento'}</span>
                                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                                                    style={{ transform: showDiscountSection ? 'rotate(180deg)' : 'rotate(0)', transition: 'transform 0.2s' }}>
                                                    <polyline points="6 9 12 15 18 9" />
                                                </svg>
                                            </button>
                                            {showDiscountSection && (
                                                <div className="pay-discount-body">
                                                    <div className="pay-discount-row">
                                                        <div className="pay-segment pay-segment-sm">
                                                            <button className={`pay-segment-btn ${discountType === 'percent' ? 'active' : ''}`} onClick={() => setDiscountType('percent')}>%</button>
                                                            <button className={`pay-segment-btn ${discountType === 'fixed' ? 'active' : ''}`} onClick={() => setDiscountType('fixed')}>$</button>
                                                        </div>
                                                        <input type="number" inputMode="decimal" className="pay-input"
                                                            placeholder={discountType === 'percent' ? 'Porcentaje' : 'Monto'}
                                                            value={discountValue} onChange={e => setDiscountValue(e.target.value)}
                                                            min="0" max={discountType === 'percent' ? '100' : subtotal.toString()} step="0.01" />
                                                    </div>
                                                    <input type="text" className="pay-input"
                                                        placeholder="Motivo del descuento (obligatorio)"
                                                        value={discountReason} onChange={e => setDiscountReason(e.target.value)} />
                                                    {discountAmount > 0 && (
                                                        <div className="pay-discount-preview">${subtotal.toFixed(2)} − ${discountAmount.toFixed(2)} = <strong>${total.toFixed(2)}</strong></div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Columna derecha: efectivo / cambio / confirmar */}
                                <div className="pay-col pay-col-main">
                                    {paymentMethod === 'cash' ? (
                                        <div className="pay-section">
                                            <div className="pay-section-title">Efectivo recibido</div>
                                            <input type="text" inputMode="decimal" className="pay-cash-input" placeholder="0.00"
                                                value={cashReceived} onChange={e => { const v = e.target.value.replace(/[^0-9.]/g, ''); setCashReceived(v) }} />
                                            <div className="pay-quick">
                                                {quickCashAmounts(payingTotal).map(a => (
                                                    <button key={a} className="pay-quick-btn" onClick={() => setCashReceived(a.toFixed(2))}>
                                                        {Math.abs(a - payingTotal) < 0.005 ? 'Exacto' : `$${a.toFixed(0)}`}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className={`pay-change ${(parseFloat(cashReceived) || 0) >= payingTotal && payingTotal > 0 ? 'ok' : ''}`}>
                                                <span>{(parseFloat(cashReceived) || 0) >= payingTotal ? 'Cambio' : 'Falta'}</span>
                                                <strong>${Math.abs((parseFloat(cashReceived) || 0) - payingTotal).toFixed(2)}</strong>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="pay-noncash">
                                            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="5" width="20" height="14" rx="2" /><line x1="2" y1="10" x2="22" y2="10" /></svg>
                                            <div>Cobra <strong>${payingTotal.toFixed(2)}</strong> {paymentMethod === 'card' ? 'con tarjeta' : 'por transferencia'} y confirma el pago.</div>
                                        </div>
                                    )}

                                    <button className="pay-confirm" onClick={handlePayment}
                                        disabled={processing || payingTotal <= 0 || (paymentMethod === 'cash' && (parseFloat(cashReceived) || 0) < payingTotal)}>
                                        {processing ? (
                                            <>
                                                <svg className="payment-spinner" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                    <circle cx="12" cy="12" r="10" opacity="0.25" /><path d="M12 2a10 10 0 0 1 10 10" strokeLinecap="round" />
                                                </svg>
                                                <span>Procesando...</span>
                                            </>
                                        ) : (
                                            <>
                                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                    <polyline points="20 6 9 17 4 12" />
                                                </svg>
                                                <span>Confirmar pago · ${payingTotal.toFixed(2)}</span>
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )
            }

            {/* Post-payment confirmation */}
            {
                showConfirmation && completedOrder && (
                    <div className="modal-overlay pay-overlay" style={{ zIndex: 9999 }}>
                        <div className="done-modal">
                            <div className="done-head">
                                <div className="done-check">
                                    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                                </div>
                                <div className="done-head-text">
                                    <h2 className="done-title">Venta completada</h2>
                                    <div className="done-meta">
                                        <span className="done-folio">{completedOrder.folio}</span>
                                        <span>{new Date(completedOrder.date).toLocaleDateString('es-MX')} {new Date(completedOrder.date).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</span>
                                    </div>
                                </div>
                            </div>

                            {completedOrder.paymentMethod === 'cash' && completedOrder.cashReceived ? (
                                <div className="done-change">
                                    <div className="done-change-label">Cambio a entregar</div>
                                    <div className="done-change-amount">${(completedOrder.changeAmount || 0).toFixed(2)}</div>
                                    <div className="done-change-sub">Recibido ${completedOrder.cashReceived.toFixed(2)} · Total ${completedOrder.total.toFixed(2)}</div>
                                </div>
                            ) : (
                                <div className="done-change done-change-paid">
                                    <div className="done-change-label">Pagado con {completedOrder.paymentMethod === 'card' ? 'tarjeta' : completedOrder.paymentMethod === 'transfer' ? 'transferencia' : 'efectivo'}</div>
                                    <div className="done-change-amount">${completedOrder.total.toFixed(2)}</div>
                                </div>
                            )}

                            <div className="done-summary">
                                <div className="done-items">
                                    {completedOrder.items.map((item, idx) => (
                                        <div key={idx} className="done-item">
                                            <span className="done-item-qty">{item.quantity}×</span>
                                            <span className="done-item-name">{item.product.name}{item.extras?.length ? ` (${item.extras.map(e => '+ ' + e.name).join(', ')})` : ''}</span>
                                            <span className="done-item-total">${(unitPrice(item) * item.quantity).toFixed(2)}</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="done-totals">
                                    <div className="done-total-row"><span>Subtotal</span><span>${completedOrder.subtotal.toFixed(2)}</span></div>
                                    {completedOrder.discountAmount > 0 && (
                                        <div className="done-total-row">
                                            <span>Descuento{completedOrder.discountReason ? ` (${completedOrder.discountReason})` : ''}</span>
                                            <span>-${completedOrder.discountAmount.toFixed(2)}</span>
                                        </div>
                                    )}
                                    <div className="done-total-row done-total-main"><span>Total</span><span>${completedOrder.total.toFixed(2)}</span></div>
                                </div>
                            </div>

                            <div className="done-actions">
                                {canPrint && <button className="done-btn done-btn-print" disabled={!printArmed} onClick={() => {
                                    if (printAgentConfigured && completedOrder) {
                                        void sendTicketToPrinter(completedOrder.orderId,
                                            completedOrder.cashReceived ? { received: completedOrder.cashReceived, change: completedOrder.changeAmount } : undefined,
                                            () => window.print())
                                    } else window.print()
                                    // Decidido: se cierra (window.print bloquea hasta cerrar el diálogo).
                                    setShowConfirmation(false); setCompletedOrder(null)
                                }}>
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                        <polyline points="6 9 6 2 18 2 18 9" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" />
                                    </svg>
                                    <span>Imprimir ticket</span>
                                </button>}
                                <button className="done-btn done-btn-new" onClick={() => { setShowConfirmation(false); setCompletedOrder(null); setMobileTab('catalog') }}>
                                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                                        <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
                                    </svg>
                                    <span>{canPrint ? 'No, nueva venta' : 'Nueva venta'}</span>
                                </button>
                            </div>
                            <Link href={`/dashboard/orders?open=${completedOrder.orderId}`} className="done-link">
                                Ver orden en detalle
                            </Link>
                        </div>
                    </div>
                )
            }

            {/* Tras cobrar una cuenta abierta: decidir rápido si se imprime (nunca se imprime solo) */}
            {printPrompt && (
                <div className="modal-overlay" onClick={() => setPrintPrompt(null)}>
                    <div className="pos-print-prompt" onClick={e => e.stopPropagation()} role="dialog" aria-label="¿Imprimir ticket?">
                        <div className="pos-print-prompt-title"><Icon name="checkCircle" size={24} /> Cuenta cobrada</div>
                        <div className="pos-print-prompt-sub">
                            {printPrompt.order.table_number || printPrompt.order.customer_name || `#${printPrompt.order.folio}`}
                            {(printPrompt.cash?.change ?? 0) > 0.005 ? ` · cambio $${(printPrompt.cash?.change ?? 0).toFixed(2)}` : ''}
                        </div>
                        <div className="pos-print-prompt-q">¿Imprimir ticket?</div>
                        <div className="pos-print-prompt-actions">
                            <button className="pos-print-prompt-no" onClick={() => setPrintPrompt(null)}>No</button>
                            <button className="pos-print-prompt-yes" disabled={!printArmed} onClick={() => {
                                const { order, cash } = printPrompt
                                setPrintPrompt(null)
                                if (printAgentConfigured) void sendTicketToPrinter(order.id, cash, () => { void reprintInBrowser(order) })
                                else void reprintInBrowser(order)
                            }}>
                                <Icon name="printer" size={20} />
                                <span>Imprimir</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Ticket for printing */}
            {
                completedOrder && (
                    <TicketPreview businessName={businessName} folio={completedOrder.folio} date={completedOrder.date}
                        serviceType={completedOrder.serviceType}
                        items={completedOrder.items.map(item => ({ name: item.product.name, quantity: item.quantity, price: unitPrice(item), notes: composeNotes(item), category: ticketCategory(item.product.id) }))}
                        subtotal={completedOrder.subtotal} discountAmount={completedOrder.discountAmount}
                        discountReason={completedOrder.discountReason} total={completedOrder.total}
                        paymentMethod={completedOrder.paymentMethod}
                        cashReceived={completedOrder.cashReceived} changeAmount={completedOrder.changeAmount} />
                )
            }

            {/* Reprint ticket from sidebar */}
            {
                reprintOrder && (
                    <TicketPreview businessName={businessName} folio={reprintOrder.folio} date={reprintOrder.date}
                        serviceType={reprintOrder.serviceType}
                        items={reprintOrder.items}
                        subtotal={reprintOrder.subtotal} discountAmount={reprintOrder.discountAmount}
                        discountReason={reprintOrder.discountReason} total={reprintOrder.total}
                        paymentMethod={reprintOrder.paymentMethod}
                        paidAmount={reprintOrder.paidAmount}
                        customerName={reprintOrder.customerName} customerPhone={reprintOrder.customerPhone}
                        deliveryAddress={reprintOrder.deliveryAddress} deliveryReference={reprintOrder.deliveryReference}
                        payWith={reprintOrder.payWith} />
                )
            }

            <LimitReachedModal
                open={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                type="orders_day"
                info={limitInfo}
                message="Has alcanzado el máximo de ventas diarias de tu plan."
                showPlanLink={ctxRole === 'OWNER'}
            />

            {/* Pedido por voz */}
            <VoiceOrderModal
                open={showVoice}
                onClose={() => setShowVoice(false)}
                products={products}
                categories={categories}
                defaultService={serviceType}
                dineInEnabled={dineInEnabled}
                onApply={applyVoiceOrder}
            />

            {/* Todas las direcciones del cliente */}
            <Modal
                open={showAllAddresses}
                onClose={() => setShowAllAddresses(false)}
                title="Direcciones del cliente"
                description={selectedCustomer ? (selectedCustomer.name || formatPhone(selectedCustomer.phone)) : undefined}
                size="sm"
            >
                <div className="pos-addr-list" role="radiogroup" aria-label="Elegir dirección de entrega">
                    {recentAddresses(selectedCustomer).map((a, i) => (
                        <button key={`${i}-${a.address}`} type="button" role="radio" aria-checked={addrChoice === i}
                            className={`pos-addr-choice ${addrChoice === i ? 'active' : ''}`}
                            onClick={() => { chooseAddress(i); setShowAllAddresses(false) }}>
                            <span className="pos-addr-main"><Icon name="pin" size={16} className="pos-inline-icon" /> {a.address}{i === 0 ? ' (última)' : ''}</span>
                            {a.reference && <span className="pos-addr-ref">{a.reference}</span>}
                            {a.last_used_at && (
                                <span className="pos-addr-ref">Usada el {new Date(a.last_used_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                            )}
                        </button>
                    ))}
                </div>
            </Modal>

            {/* WhatsApp de una cuenta abierta */}
            <Modal
                open={!!waMenuOrder}
                onClose={() => setWaMenuOrder(null)}
                title="Enviar por WhatsApp"
                description={waMenuOrder ? `${waMenuOrder.customer_name || waMenuOrder.table_number || `#${waMenuOrder.folio}`} · ${formatPhone(waMenuOrder.customer_phone)}` : undefined}
                size="sm"
            >
                {waMenuOrder && (
                    <div className="pos-wa-options">
                        <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'summary')}>
                            <Icon name="receipt" size={24} />
                            <span className="pos-wa-option__text">
                                <strong>Enviar resumen del pedido</strong>
                                <span>Productos y total actuales de la cuenta</span>
                            </span>
                        </button>
                        {/* Para llevar: avisar que ya puede pasar por su pedido */}
                        {waMenuOrder.service_type === 'takeaway' && (
                            <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'ready')}>
                                <Icon name="bag" size={24} />
                                <span className="pos-wa-option__text">
                                    <strong>Avisar: pedido listo para recoger</strong>
                                    <span>Le llega «tu pedido está listo, ya puedes pasar por él»</span>
                                </span>
                            </button>
                        )}
                        {/* A domicilio: pedido listo, sale en cuanto haya repartidor */}
                        {waMenuOrder.service_type === 'delivery' && (
                            <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'ready_delivery')}>
                                <Icon name="bike" size={24} />
                                <span className="pos-wa-option__text">
                                    <strong>Avisar: pedido listo</strong>
                                    <span>Le llega «ya está listo; te avisamos en cuanto salga a tu domicilio»</span>
                                </span>
                            </button>
                        )}
                        {waMenuOrder.service_type === 'delivery' && (
                            <button type="button" className="pos-wa-option" onClick={() => void handleResendSummary(waMenuOrder, 'ask_change')}>
                                <Icon name="banknote" size={24} />
                                <span className="pos-wa-option__text">
                                    <strong>Preguntar con cuánto paga</strong>
                                    <span>Para que el repartidor le lleve cambio</span>
                                </span>
                            </button>
                        )}
                    </div>
                )}
            </Modal>

            {/* Cancel order confirmation */}
            <Modal
                open={!!cancellingOrder}
                onClose={() => setCancellingOrder(null)}
                title="Cancelar orden"
                description={cancellingOrder ? `${cancellingOrder.table_number || `#${cancellingOrder.folio}`} · ${cancellingOrder.items.length} ${cancellingOrder.items.length === 1 ? 'producto' : 'productos'} · $${cancellingOrder.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0).toFixed(2)}` : undefined}
                size="sm"
                critical
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setCancellingOrder(null)}>No, volver</Button>
                        <Button variant="danger" onClick={handleCancelOrder} loading={processing} disabled={!cancelReason.trim()}>Sí, cancelar orden</Button>
                    </>
                }
            >
                <form className="ui-form" onSubmit={(e) => { e.preventDefault(); if (cancelReason.trim() && !processing) handleCancelOrder() }}>
                    <InlineAlert tone="warning">La orden se cancela y queda registrada en auditoría. No se puede deshacer.</InlineAlert>
                    <FormField label="Motivo de la cancelación" htmlFor="pos-cancel-reason">
                        <Input id="pos-cancel-reason" placeholder="Ej. el cliente canceló, error de captura" value={cancelReason} onChange={e => setCancelReason(e.target.value)} autoComplete="off" data-autofocus />
                    </FormField>
                    <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                </form>
            </Modal>
        </div >
    )
}
