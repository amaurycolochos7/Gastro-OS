'use client'

import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Icon } from '@/components/ui/Icon'
import { SearchInput, normalizeSearch, FormField, Input, QuantityControl } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Toast'
import { InlineAlert } from '@/components/ui/Feedback'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { Product, Category, CashRegister, PaymentMethod } from '@/lib/types'
import { checkLimit, LimitResult } from '@/lib/limits'
import { LimitReachedModal } from '@/components/LimitReachedModal'
import TicketPreview from './TicketPreview'
import { VoiceOrderModal, type VoiceOrderResult } from './VoiceOrder'
import { normalizePhone, formatPhone } from '@/lib/whatsapp/phone'
import { printOrderTicket, fetchAutoPrint, setPrintingEnabled } from '@/lib/print/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { applyOpLocal, runOpRemote, OpError, type LocalOrder, type LocalOrderItem, type PosOp, type ItemRow, type PaymentRow } from '@/lib/offline/pos-ops'
import { enqueue, mustQueue, onSynced, pendingOps } from '@/lib/offline/outbox'
import { isOnline, isTransientError, markOffline, markOnline, onOnlineChange, withTimeout } from '@/lib/offline/net'
import { newId } from '@/lib/offline/store'
import { baseKey, openKey, loadCached, saveCached, nextLocalFolio, syncCustomers, searchCustomersLocal, rememberCustomerLocal } from '@/lib/offline/pos-cache'
import { SyncStatus } from './SyncStatus'

// ── Types ──

interface OrderItem {
    product: Product
    quantity: number
    notes?: string
}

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

type BaseData = {
    business: { operation_mode: string | null; kitchen_enabled: boolean | null; name: string | null } | null
    register: CashRegister | null
    cats: Category[]
    prods: Product[]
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

function getSlaClass(createdAt: string, status: string): string {
    if (status === 'READY') return 'sla-blue'
    if (status === 'PAID') return 'sla-green'
    const mins = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000)
    if (mins < 10) return 'sla-green'
    if (mins < 20) return 'sla-amber'
    return 'sla-red'
}

function getTimeSince(date: string): string {
    const mins = Math.floor((Date.now() - new Date(date).getTime()) / 60000)
    return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`
}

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
    const { businessId: ctxBusinessId, userId: ctxUserId, role: ctxRole } = useBusiness()

    // Core data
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
    const [serviceType, setServiceType] = useState<ServiceType>('dine_in')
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
    const [, setSlaTickForceUpdate] = useState(0)

    // Mobile
    const [mobileTab, setMobileTab] = useState<MobileTab>('catalog')

    // Sin internet: el POS trabaja con lo guardado en el dispositivo y sube los cambios al volver.
    const [online, setOnline] = useState(true)
    const [noOfflineData, setNoOfflineData] = useState(false)
    const serverOrdersRef = useRef<OpenOrder[] | null>(null)
    // WhatsApp: "enviado" se muestra en el mismo botón (sin aviso abajo)
    const [sentId, setSentId] = useState<string | null>(null)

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
        (sum, item) => sum + item.product.price * item.quantity, 0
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
            setPrintAgentConfigured(d.agent)
            setPrintEnabled(d.printEnabled !== false)
            setCashRegister(d.register)
            setCategories(d.cats || [])
            setProducts(d.prods || [])
        }
        let fresh: BaseData | null = null
        if (isOnline()) {
            try {
                // Las consultas son independientes: en paralelo (1 viaje en vez de 4 seguidos).
                const [biz, reg, cats, prods, print] = await withTimeout(Promise.all([
                    supabase.from('businesses').select('operation_mode, kitchen_enabled, name').eq('id', bizId).single(),
                    supabase.from('cash_registers').select('*')
                        .eq('business_id', bizId).eq('opened_by', uid).eq('status', 'open')
                        .is('deleted_at', null).maybeSingle(),
                    supabase.from('categories').select('*').eq('business_id', bizId).order('position'),
                    supabase.from('products').select('*').eq('business_id', bizId).is('deleted_at', null).order('name'),
                    fetchAutoPrint(),
                ]), 12_000)
                const failed = [biz, reg, cats, prods].find(r => r.error)
                if (!failed) {
                    fresh = { business: biz.data, register: reg.data, cats: cats.data || [], prods: prods.data || [], agent: print.agentConfigured, printEnabled: print.enabled }
                } else if (isTransientError(failed.error, failed.status)) markOffline()
            } catch {
                markOffline()
            }
        }
        if (fresh) {
            apply(fresh)
            setNoOfflineData(false)
            void saveCached(baseKey(bizId, uid), fresh)
            // Clientes frecuentes al dispositivo (para encontrarlos sin internet)
            void syncCustomers(supabase, bizId)
        } else {
            const cached = await loadCached<BaseData>(baseKey(bizId, uid))
            if (cached) { apply({ ...cached, agent: false }); setNoOfflineData(false) }
            else setNoOfflineData(true)
        }
        setLoading(false)
    }, [supabase, ctxBusinessId, getUserId])

    // Solo la PRIMERA carga muestra "Cargando...": las recargas por realtime reemplazan la lista
    // sin parpadear ni re-animar las tarjetas.
    const openOrdersLoadedRef = useRef(false)
    /** Lo último del servidor + los cambios hechos aquí que aún no se suben (en orden). */
    const recomputeOpenOrders = useCallback(async () => {
        if (!businessId) return
        const ops = await pendingOps(businessId)
        setOpenOrders(ops.reduce(applyOpLocal, serverOrdersRef.current || []))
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
                    .select('id, folio, table_number, status, total_snapshot, subtotal_snapshot, discount_amount, discount_reason, created_at, service_type, customer_name, customer_phone, dispatched_at, delivery_address, delivery_reference, pay_with, order_items(id, name_snapshot, quantity, price_snapshot, notes, product_id), payments(id, amount, status, deleted_at)')
                    .eq('business_id', businessId)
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
            void saveCached(openKey(businessId), server)
        } else if (!serverOrdersRef.current) {
            serverOrdersRef.current = (await loadCached<OpenOrder[]>(openKey(businessId))) || []
        }
        await recomputeOpenOrders()
        openOrdersLoadedRef.current = true
        setLoadingOpenOrders(false)
    }, [businessId, supabase, recomputeOpenOrders])

    useEffect(() => { loadData() }, [loadData])

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- estado inicial de la conexión
        setOnline(isOnline())
        return onOnlineChange((on) => {
            setOnline(on)
            if (on) { void loadData(true); void loadOpenOrders() }
        })
    }, [loadData, loadOpenOrders])

    useEffect(() => onSynced(() => { void loadOpenOrders() }), [loadOpenOrders])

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

    // ── Realtime ──

    const scheduleReload = useCallback(() => {
        if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
        reloadTimerRef.current = setTimeout(() => loadOpenOrders(), 300)
    }, [loadOpenOrders])

    useEffect(() => {
        if (!businessId) return
        const channel = supabase
            .channel('pos-open-orders')
            .on('postgres_changes', {
                event: 'INSERT', schema: 'public', table: 'orders',
                filter: `business_id=eq.${businessId}`,
            }, () => scheduleReload())
            .on('postgres_changes', {
                event: 'UPDATE', schema: 'public', table: 'orders',
                filter: `business_id=eq.${businessId}`,
            }, () => scheduleReload())
            .on('postgres_changes', {
                event: 'INSERT', schema: 'public', table: 'payments',
                filter: `business_id=eq.${businessId}`,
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
    }, [businessId, scheduleReload, supabase])

    // Polling fallback
    useEffect(() => {
        if (realtimeStatus === 'error') {
            pollingIntervalRef.current = setInterval(loadOpenOrders, 10000)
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

    const openCustomizeModal = (product: Product) => {
        setCustomizingProduct(product)
        setCustomQuantity(1)
        setCustomNotes('')
        setShowCustomizeModal(true)
    }

    const confirmAddProduct = () => {
        if (!customizingProduct) return
        const newItem: OrderItem = {
            product: customizingProduct, quantity: customQuantity,
            notes: customNotes.trim() || undefined,
        }
        setOrderItems(prev => {
            if (!newItem.notes) {
                const existing = prev.find(i => i.product.id === customizingProduct.id && !i.notes)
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
    const quickAddProduct = (product: Product) => {
        const now = Date.now()
        if (lastQuickAdd.current.id === product.id && now - lastQuickAdd.current.t < 120) return
        lastQuickAdd.current = { id: product.id, t: now }
        setOrderItems(prev => {
            const existing = prev.find(i => i.product.id === product.id && !i.notes)
            if (existing) return prev.map(i => i === existing ? { ...i, quantity: i.quantity + 1 } : i)
            return [...prev, { product, quantity: 1 }]
        })
    }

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

    const updateQuantity = (index: number, delta: number) => {
        setOrderItems(prev => prev
            .map((item, i) => i === index ? { ...item, quantity: item.quantity + delta } : item)
            .filter(item => item.quantity > 0))
    }

    const removeItem = (index: number) => {
        setOrderItems(prev => prev.filter((_, i) => i !== index))
    }

    const formatNotesForDB = (item: OrderItem): string | undefined => item.notes || undefined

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

    // ── Guardar un cambio: con internet va directo; sin internet (o con cambios en cola) se guarda
    //    en el dispositivo, se ve al instante y se sube solo al volver la conexión. ──
    const commit = async (op: PosOp): Promise<{ ok: boolean; folio?: string; queued?: boolean }> => {
        const orderId = op.kind === 'create' ? op.order.id : op.orderId
        if (isOnline() && !(await mustQueue(orderId))) {
            try {
                const r = await runOpRemote(supabase, op)
                markOnline()
                return { ok: true, folio: r.folio }
            } catch (e) {
                const err = e instanceof OpError ? e : new OpError(String((e as Error)?.message || e), true)
                if (!err.transient) { showToast('Error: ' + err.message, 'error'); return { ok: false } }
                if (/fetch|network|Load failed|timeout/i.test(err.message)) markOffline()
            }
        }
        let queuedOp = op
        if (op.kind === 'create' && !op.localFolio) queuedOp = { ...op, localFolio: await nextLocalFolio(businessId) }
        await enqueue(queuedOp, businessId)
        setOpenOrders(prev => applyOpLocal(prev, queuedOp))
        return { ok: true, queued: true, folio: queuedOp.kind === 'create' ? queuedOp.localFolio : undefined }
    }

    const itemRows = (orderId: string): ItemRow[] => orderItems.map(item => ({
        id: newId(), order_id: orderId, business_id: businessId,
        product_id: item.product.id, name_snapshot: item.product.name,
        price_snapshot: item.product.price, quantity: item.quantity,
        notes: formatNotesForDB(item) || null,
    }))

    /** Límite de órdenes del plan: solo se revisa con internet (sin red, el servidor lo valida al subir). */
    const limitAllows = async (): Promise<boolean> => {
        if (!isOnline()) return true
        try {
            const r = await withTimeout(checkLimit(supabase, businessId, 'orders_day'), 6000)
            if (!r.allowed) { setLimitInfo(r); setShowLimitModal(true); return false }
        } catch { /* sin respuesta: no se bloquea la venta */ }
        return true
    }

    // ── Impresión por el agente ──
    // Con agente: el ticket sale en la impresora del negocio aunque se cobre desde el celular.
    // Sin agente (o si la API dice que no hay): `fallback` (window.print del navegador, como antes).
    const sendTicketToPrinter = async (
        orderId: string,
        cash?: { received?: number; change?: number },
        fallback?: () => void,
    ) => {
        if (!isOnline()) { showToast('Sin internet no hay impresión', 'error'); return }
        if (!printEnabled) { showToast('La impresión está apagada (Imprimir: No)', 'error'); return }
        if (openOrders.some(o => o.id === orderId && o.pending)) { showToast('La orden aún se está subiendo: intenta en unos segundos', 'error'); return }
        const r = await printOrderTicket(orderId, { cash })
        if (r.mode === 'browser') { fallback?.(); return }
        showToast(r.message, r.mode === 'queued' && r.connected ? 'success' : 'error')
    }

    // ── "Ya salió" (pedidos a domicilio) ──
    // Marca la hora de salida; si el pedido tiene teléfono, el servidor le manda "va en camino" por WhatsApp.
    // ── Reenviar resumen por WhatsApp (p. ej. después de agregar productos a la cuenta) ──
    const [resendingId, setResendingId] = useState<string | null>(null)
    const handleResendSummary = async (order: OpenOrder, kind: 'summary' | 'ask_change' = 'summary') => {
        setWaMenuOrder(null)
        setResendingId(order.id)
        try {
            const r = await fetch('/api/whatsapp/resend', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: order.id, kind }),
            })
            const d = await r.json().catch(() => ({}))
            const sent = kind === 'ask_change'
                ? `Se preguntó a ${formatPhone(order.customer_phone)} con cuánto paga`
                : `Resumen enviado a ${formatPhone(order.customer_phone)}`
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
        setOrderItems(prev => [...prev, ...r.items.map(i => ({ product: i.product, quantity: i.quantity, notes: i.notes }))])
        setServiceType(r.serviceType)
        if (r.label) setTableNumber(r.label)
        if (r.phone) setCustomerPhone(r.phone)
        setSelectedCustomer(null); setCustHits([]); setCustSearchFor(null); setAddrChoice('new')
        setDeliveryAddress(r.address); setDeliveryReference(r.reference); setPayWith(r.payWith)
        setShowVoice(false)
        setMobileTab('builder')
    }

    // ── Retomar (select open order) ──

    const handleRetomar = async (order: OpenOrder) => {
        setEditingOrderId(order.id)
        setEditingOrderLabel(order.table_number || order.folio)
        setEditingOrderItems(order.items)
        setTableNumber(order.table_number || '')
        setCustomerPhone(order.customer_phone ? formatPhone(order.customer_phone) : '')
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
        setPayingOpenOrderId(null)
    }

    // ── Teléfono de una orden ya creada (Retomar) ──
    // Si antes no tenía teléfono, al guardarlo el servidor le manda el resumen por WhatsApp.
    const editingOrder = editingOrderId ? openOrders.find(o => o.id === editingOrderId) : null
    const editingPhoneChanged = !!editingOrder &&
        (normalizePhone(customerPhone) ?? null) !== (editingOrder.customer_phone ?? null) &&
        (!customerPhone.trim() || !!normalizePhone(customerPhone))

    const handleSaveOrderPhone = async () => {
        if (!editingOrder) return
        const phone = customerPhone.trim() ? normalizePhone(customerPhone) : null
        if (customerPhone.trim() && !phone) { showToast('El teléfono debe tener 10 dígitos', 'error'); return }
        setProcessing(true)
        const r = await commit({ kind: 'phone', orderId: editingOrder.id, phone })
        setProcessing(false)
        if (r.ok && !r.queued) loadOpenOrders()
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
            // Si escribieron el teléfono al retomar y no tocaron "Guardar teléfono", se guarda aquí.
            const phone = editingPhoneChanged ? (customerPhone.trim() ? normalizePhone(customerPhone) : null) : undefined
            const r = await commit({
                kind: 'add_items', orderId: editingOrderId, items: itemRows(editingOrderId),
                phone, reopen: currentOrder?.status === 'PAID',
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
                    id: orderId, business_id: businessId, status: 'OPEN',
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
            setOrderItems([]); setTableNumber(''); setCustomerPhone(''); resetDeliveryFields(); setServiceType('dine_in')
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
        // Lo ya pagado: del servidor (lo más exacto) o, sin internet, lo guardado en el dispositivo.
        let paidSoFar = order.paid
        if (isOnline() && !order.pending) {
            try {
                const { data: payments, error } = await withTimeout(supabase
                    .from('payments')
                    .select('amount')
                    .eq('order_id', order.id)
                    .eq('status', 'paid')
                    .is('deleted_at', null), 6000)
                if (!error) paidSoFar = (payments || []).reduce((s: number, p: { amount: number }) => s + Number(p.amount), 0)
            } catch { /* sin conexión */ }
        }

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

    const handlePayment = async () => {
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
            if (isOnline() && printEnabled && !r.queued) {
                const received = paymentMethod === 'cash' ? parseFloat(cashReceived) || undefined : undefined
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
                id: orderId, business_id: businessId, status: initialStatus,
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
        setShowConfirmation(true)
        setOrderItems([]); setShowPaymentModal(false); setProcessing(false)
        setTableNumber(''); setCustomerPhone(''); resetDeliveryFields()
        setDiscountValue(''); setDiscountReason(''); setDiscountType('percent')
        setCashReceived(''); setShowDiscountSection(false)
        if (!r.queued) loadOpenOrders()
    }

    /** "Imprimir: Sí/No". Al apagar se avisa que se cancelan los tickets en espera. */
    const canTogglePrint = ctxRole === 'OWNER' || ctxRole === 'ADMIN' || ctxRole === 'CASHIER'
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

    // Se puede imprimir: con internet y con la impresión encendida.
    const canPrint = online && printEnabled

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
            <div className="flex flex-col items-center justify-center" style={{ height: 'calc(100vh - 100px)' }}>
                <div className="card text-center" style={{ maxWidth: 400 }}>
                    <h2 className="text-xl font-bold mb-md">Sin turno abierto</h2>
                    <p className="text-muted mb-md">Debes abrir tu turno de caja para poder cobrar</p>
                    <a href="/dashboard/cash" className="btn btn-primary btn-lg">Ir a Caja</a>
                </div>
            </div>
        )
    }

    // ── Payment total for open order
    const payingOrder = payingOpenOrderId ? openOrders.find(o => o.id === payingOpenOrderId) : null
    const payingTotal = payingOrder
        ? payingOrder.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0) - alreadyPaidAmount : total

    return (
        <div className="pos-layout-v2">
            <SyncStatus online={online} variant="float" />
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
                            {filteredProducts.map(product => {
                                const inOrder = qtyInOrder.get(product.id) || 0
                                return (
                                    <div key={product.id} className={`pos-product-tile${inOrder ? ' is-in-order' : ''}`}>
                                        <button
                                            type="button"
                                            className="pos-product-tile__main"
                                            onClick={() => quickAddProduct(product)}
                                            aria-label={`Agregar ${product.name}, $${product.price.toFixed(2)}${inOrder ? `, ${inOrder} en la orden` : ''}`}
                                        >
                                            <span className="pos-product-tile__name">{product.name}</span>
                                            <span className="pos-product-tile__price">${product.price.toFixed(2)}</span>
                                        </button>
                                        {inOrder > 0 && <span className="pos-product-tile__qty" aria-hidden="true">{inOrder}</span>}
                                        <button
                                            type="button"
                                            className="pos-product-tile__more"
                                            onClick={() => openCustomizeModal(product)}
                                            aria-label={`Cantidad y notas para ${product.name}`}
                                            title="Cantidad y notas"
                                        >
                                            <Icon name="edit" size={16} />
                                        </button>
                                    </div>
                                )
                            })}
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
                        {!editingOrderId && (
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
                        {!editingOrderId && (
                            <input
                                type="tel" inputMode="tel" autoComplete="off"
                                className="pos-builder-table-input"
                                placeholder="WhatsApp (opcional)"
                                title="Si pones el teléfono del cliente, le llega el resumen y el aviso de su pedido por WhatsApp"
                                aria-label="Teléfono del cliente para WhatsApp (opcional)"
                                value={customerPhone}
                                onFocus={() => setCustSearchFor('phone')}
                                onBlur={() => setTimeout(() => setCustSearchFor(s => (s === 'phone' ? null : s)), 250)}
                                onChange={e => {
                                    setCustomerPhone(e.target.value); setCustSearchFor('phone')
                                    if (selectedCustomer && normalizePhone(e.target.value) !== selectedCustomer.phone) setSelectedCustomer(null)
                                }}
                                style={customerPhone.trim() && !normalizePhone(customerPhone)
                                    ? { borderColor: 'var(--color-warning)' }
                                    : normalizePhone(customerPhone) ? { borderColor: 'var(--color-success)' } : undefined}
                            />
                        )}
                        {editingOrderId && !payingOpenOrderId && (
                            <>
                                <input
                                    type="tel" inputMode="tel" autoComplete="off"
                                    className="pos-builder-table-input"
                                    placeholder="WhatsApp (opcional)"
                                    aria-label="Teléfono del cliente para WhatsApp (opcional)"
                                    value={customerPhone}
                                    onChange={e => setCustomerPhone(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter' && editingPhoneChanged && !processing) handleSaveOrderPhone() }}
                                    style={customerPhone.trim() && !normalizePhone(customerPhone)
                                        ? { borderColor: 'var(--color-warning)' } : undefined}
                                />
                                {editingPhoneChanged && (
                                    <button className="btn btn-primary btn-sm pos-order-fields-btn" onClick={handleSaveOrderPhone} disabled={processing}>
                                        Guardar teléfono
                                    </button>
                                )}
                            </>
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

                    {/* Fila 3: tipo de servicio */}
                    {!editingOrderId && (
                            <div className="pos-service-toggle">
                                <button
                                    className={`pos-service-btn ${serviceType === 'dine_in' ? 'active' : ''}`}
                                    onClick={() => setServiceType('dine_in')}>
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11l19-9-9 19-2-8-8-2z" /></svg>
                                    <span>Aquí</span>
                                </button>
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
                    {!editingOrderId && serviceType === 'delivery' && (() => {
                        const pay = Number(payWith.replace(/[$,\s]/g, ''))
                        const hasPay = payWith.trim() !== '' && Number.isFinite(pay) && pay > 0
                        const change = hasPay ? pay - total : 0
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
                                            : total <= 0 ? 'Agrega productos'
                                                : change >= 0 ? `Cambio: $${change.toFixed(2)}`
                                                    : `Faltan: $${Math.abs(change).toFixed(2)}`}
                                    </span>
                                </div>
                            </div>
                        )
                    })()}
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
                            {orderItems.map((item, index) => (
                                <div key={index} className="order-item">
                                    <div className="order-item-info">
                                        <div className="order-item-name">{item.product.name}</div>
                                        {item.notes && <div className="order-item-notes">{item.notes}</div>}
                                        <div className="order-item-price">${(item.product.price * item.quantity).toFixed(2)}</div>
                                    </div>
                                    <div className="order-item-qty">
                                        <button className="btn btn-icon btn-secondary" onClick={() => updateQuantity(index, -1)}>−</button>
                                        <span>{item.quantity}</span>
                                        <button className="btn btn-icon btn-secondary" onClick={() => updateQuantity(index, 1)}>+</button>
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
                    ) : (
                        openOrders.map(order => {
                            const orderTotal = order.items.reduce((s, i) => s + i.price_snapshot * i.quantity, 0)
                            const slaClass = getSlaClass(order.created_at, order.status)
                            const isSelected = editingOrderId === order.id
                            const statusLabel = order.status === 'PAID' ? 'Pagada' : order.status === 'READY' ? 'Lista' : order.status === 'IN_PREP' ? 'Preparando' : 'Abierta'
                            const statusIcon = order.status === 'PAID'
                                ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--success)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" /></svg>
                                : order.status === 'READY'
                                    ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--success)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
                                    : order.status === 'IN_PREP'
                                        ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--warning-fill)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" /></svg>
                                        : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--ink-2)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline points="10 9 9 9 8 9" /></svg>

                            return (
                                <div key={order.id}
                                    className={`pos-sidebar-card ${slaClass} ${isSelected ? 'card-selected' : ''}`}
                                    onClick={() => handleRetomar(order)}>

                                    {/* Status strip header */}
                                    <div className={`pos-card-status-strip ${slaClass}`}>
                                        <span className="pos-card-status-label">{statusIcon}<span>{statusLabel}</span></span>
                                        <span className="pos-card-strip-end">
                                            {order.pending && <span className="pos-card-pending" title="Hecha sin internet: se sube sola al volver la conexión"><Icon name="wifiOff" size={16} /> Por subir</span>}
                                            <span className={`pos-time-badge ${slaClass}`}>
                                                {getTimeSince(order.created_at)}
                                            </span>
                                        </span>
                                    </div>

                                    {/* Order identity */}
                                    <div className="pos-card-identity">
                                        <span className="pos-card-folio">
                                            {order.table_number || `#${order.folio}`}
                                        </span>
                                        <span className="pos-card-item-count">{order.items.length} {order.items.length === 1 ? 'producto' : 'productos'}</span>
                                    </div>
                                    {(order.customer_phone || order.service_type === 'delivery' || order.delivery_address || order.pay_with) && (
                                        <div className="pos-card-delivery">
                                            {(order.service_type === 'delivery' || order.customer_phone) && (
                                                <div className="pos-card-delivery-line">
                                                    {order.service_type === 'delivery' && (
                                                        <span style={{ fontWeight: 600, color: order.dispatched_at ? 'var(--color-success)' : 'var(--color-primary)' }}>
                                                            {order.dispatched_at ? <><Icon name="bike" size={16} className="pos-inline-icon" /> En camino</> : <><Icon name="home" size={16} className="pos-inline-icon" /> A domicilio</>}
                                                        </span>
                                                    )}
                                                    {order.customer_phone && (
                                                        <span title="Recibe avisos por WhatsApp"><Icon name="message" size={16} className="pos-inline-icon" /> {formatPhone(order.customer_phone)}</span>
                                                    )}
                                                </div>
                                            )}
                                            {order.delivery_address && (
                                                <div className="pos-card-delivery-addr">
                                                    <Icon name="pin" size={16} className="pos-inline-icon" /> {order.delivery_address}{order.delivery_reference ? ` · ${order.delivery_reference}` : ''}
                                                </div>
                                            )}
                                            {order.pay_with != null && Number(order.pay_with) > 0 && (
                                                <div className="pos-card-delivery-pay">
                                                    <Icon name="banknote" size={16} className="pos-inline-icon" /> Paga con ${Number(order.pay_with).toFixed(2)}
                                                    {Number(order.pay_with) >= orderTotal
                                                        ? ` · cambio $${(Number(order.pay_with) - orderTotal).toFixed(2)}`
                                                        : ` · faltan $${(orderTotal - Number(order.pay_with)).toFixed(2)}`}
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Item list */}
                                    <div className="pos-card-items-list">
                                        {order.items.slice(0, 3).map((item, idx) => (
                                            <div key={idx} className="pos-card-item-row">
                                                <span className="pos-card-item-qty">{item.quantity}×</span>
                                                <span className="pos-card-item-name">{item.name_snapshot}</span>
                                                <span className="pos-card-item-price">${(item.price_snapshot * item.quantity).toFixed(2)}</span>
                                            </div>
                                        ))}
                                        {order.items.length > 3 && (
                                            <div className="pos-card-items-more">+{order.items.length - 3} más...</div>
                                        )}
                                    </div>

                                    {/* Total row */}
                                    <div className="pos-card-total-row">
                                        <span className="pos-card-total-label">Total</span>
                                        <span className="pos-card-total-amount">${orderTotal.toFixed(2)}</span>
                                    </div>

                                    {/* Actions: fila 1 = acción principal (a lo ancho), fila 2 = Retomar + íconos.
                                        Así nunca se desborda la columna ni se parte el texto de los botones. */}
                                    {(() => {
                                        const isPaid = order.status === 'PAID'
                                        const showDispatch = order.service_type === 'delivery' && !order.dispatched_at
                                        const showCobrar = !isPaid && operationMode === 'counter'
                                        const showCancel = !isPaid && (order.status === 'OPEN' || order.status === 'IN_PREP' || order.status === 'READY')
                                        const mainCount = (showDispatch ? 1 : 0) + (showCobrar || isPaid ? 1 : 0)
                                        return (
                                            <div className="pos-card-actionbar">
                                                {mainCount > 0 && (
                                                    <div className={`pos-card-actionbar-main ${mainCount === 1 ? 'single' : ''}`}>
                                                        {showDispatch && (
                                                            <button className="pos-card-action-btn pos-card-action-finalizar"
                                                                onClick={(e) => { e.stopPropagation(); handleDispatch(order) }}
                                                                disabled={processing}
                                                                title={order.customer_phone ? 'Marca que salió y avisa al cliente por WhatsApp' : 'Marca que el pedido salió'}>
                                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></svg>
                                                                <span>Ya salió</span>
                                                            </button>
                                                        )}
                                                        {isPaid && (
                                                            <button className="pos-card-action-btn pos-card-action-finalizar"
                                                                onClick={(e) => { e.stopPropagation(); handleFinalizeOrder(order) }}
                                                                disabled={processing}>
                                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>
                                                                <span>Finalizar</span>
                                                            </button>
                                                        )}
                                                        {showCobrar && (
                                                            <button className="pos-card-action-btn pos-card-action-cobrar"
                                                                onClick={(e) => { e.stopPropagation(); handleOpenPaymentForOrder(order) }}
                                                                disabled={processing}>
                                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2" /><line x1="1" y1="10" x2="23" y2="10" /></svg>
                                                                <span>Cobrar</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                                <div className="pos-card-actionbar-sub">
                                                    <button className="pos-card-action-btn pos-card-action-retomar"
                                                        onClick={(e) => { e.stopPropagation(); handleRetomar(order) }}>
                                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><rect x="8" y="2" width="8" height="4" rx="1" ry="1" /></svg>
                                                        <span>Retomar</span>
                                                    </button>
                                                    <div className="pos-card-actionbar-icons">
                                                    {/* WhatsApp: enviar resumen o preguntar con cuánto paga */}
                                                    {order.customer_phone && waState?.enabled && (
                                                        <button className="pos-card-action-btn pos-card-action-icon pos-card-action-wa"
                                                            onClick={(e) => { e.stopPropagation(); setWaMenuOrder(order) }}
                                                            disabled={resendingId === order.id}
                                                            title="Enviar por WhatsApp" aria-label="Enviar por WhatsApp" aria-haspopup="dialog">
                                                            {resendingId === order.id
                                                                ? <span className="pos-card-action-spin" aria-hidden />
                                                                : sentId === order.id ? <Icon name="check" size={16} /> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" /></svg>}
                                                        </button>
                                                    )}
                                                    {/* Imprimir: también sin pagar (ticket del repartidor con NO PAGADO y cambio) */}
                                                    {canPrint && <button className="pos-card-action-btn pos-card-action-icon pos-card-action-retomar"
                                                        onClick={(e) => { e.stopPropagation(); handleReprintFromSidebar(order) }}
                                                        title={isPaid ? 'Reimprimir ticket' : 'Imprimir ticket (no pagado)'}
                                                        aria-label={isPaid ? 'Reimprimir ticket' : 'Imprimir ticket'}>
                                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 6 2 18 2 18 9" /><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" /><rect x="6" y="14" width="12" height="8" /></svg>
                                                    </button>}
                                                    {showCancel && (
                                                        <button className="pos-card-action-btn pos-card-action-icon pos-card-action-cancel"
                                                            onClick={(e) => { e.stopPropagation(); setCancellingOrder(order); setCancelReason('') }}
                                                            title="Cancelar orden" aria-label="Cancelar orden">
                                                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                                                        </button>
                                                    )}
                                                    </div>
                                                </div>
                                            </div>
                                        )
                                    })()}
                                </div>
                            )
                        })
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
                        Agregar · ${(customizingProduct.price * customQuantity).toFixed(2)}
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
                        <FormField label="Notas para cocina" htmlFor="pos-custom-notes" optional>
                            <Input id="pos-custom-notes" placeholder="Ej. sin cebolla, extra queso" value={customNotes} onChange={e => setCustomNotes(e.target.value)} autoComplete="off" data-autofocus />
                        </FormField>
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
                                                <button className={`pay-segment-btn ${serviceType === 'dine_in' ? 'active' : ''}`} onClick={() => setServiceType('dine_in')}>En local</button>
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
                                            <span className="done-item-name">{item.product.name}</span>
                                            <span className="done-item-total">${(item.product.price * item.quantity).toFixed(2)}</span>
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
                                {canPrint && <button className="done-btn done-btn-print" onClick={() => {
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
                            <button className="pos-print-prompt-yes" onClick={() => {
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
                        items={completedOrder.items.map(item => ({ name: item.product.name, quantity: item.quantity, price: item.product.price, notes: item.notes, category: ticketCategory(item.product.id) }))}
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
