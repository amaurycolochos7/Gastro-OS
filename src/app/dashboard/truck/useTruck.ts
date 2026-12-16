'use client'

// Estado y acciones de «Mi fila». La venta, la carta, el cliente y la sincronización son los del
// punto de venta (usePosController); aquí solo cambia la forma de trabajar.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@/components/ui/Toast'
import { useBusiness } from '@/lib/context/BusinessContext'
import { hasPermission } from '@/lib/permissions'
import { subscribeSync, type SyncState } from '@/lib/offline/outbox'
import { opOrderId, type PaymentRow } from '@/lib/offline/pos-ops'
import { isOnline } from '@/lib/offline/net'
import { newId } from '@/lib/offline/store'
import { rememberCustomerLocal } from '@/lib/offline/pos-cache'
import type { PaymentMethod } from '@/lib/types'
import { truckDraftKey } from '@/lib/truck/mode'
import { arrivedAt, balanceOf, buildQueue, cents, nextCallNumber, repeatedNumbers, whoOf } from '@/lib/truck/queue'
import { usePosController } from '../pos/usePosController'
import type { OpenOrder, OrderItem, ServiceType } from '../pos/model'

export type View = 'queue' | 'sell' | 'pay' | 'paid' | 'reorder'
export type PayTarget = { type: 'draft' } | { type: 'order'; id: string }
export type Receipt = { orderId: string; who: string; total: number; received: number | null; change: number; ready: boolean }

type Draft = { items: OrderItem[]; name: string; phone: string; service: ServiceType; address: string; reference: string; payWith: string }

export function useTruck() {
    const pos = usePosController()
    const { userId, businessId, branchId, role, permissionOverrides } = useBusiness()
    const toast = useToast()
    const { openOrders, customer, orderItems, setOrderItems, serviceType, setServiceType } = pos

    const [view, setView] = useState<View>('queue')
    /** Pedido consultado; en teléfono, `detailOpen` muestra su detalle. */
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [detailOpen, setDetailOpen] = useState(false)
    const [target, setTarget] = useState<PayTarget>({ type: 'draft' })
    const [receipt, setReceipt] = useState<Receipt | null>(null)
    const [addingTo, setAddingTo] = useState<string | null>(null)
    const stash = useRef<Draft | null>(null)
    const [sync, setSync] = useState<SyncState | null>(null)
    useEffect(() => subscribeSync(setSync), [])
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])

    const queue = useMemo(() => buildQueue(openOrders), [openOrders])
    const all = useMemo(() => [...queue.ready, ...queue.preparing, ...queue.waiting, ...queue.owed], [queue])
    const repeated = useMemo(() => repeatedNumbers(all), [all])
    const selected = all.find((o) => o.id === selectedId) || queue.preparing[0] || queue.waiting[0] || queue.ready[0] || queue.owed[0] || null
    /** Cobros rechazados por el servidor: el saldo de esas cuentas no es de fiar. */
    const unknown = useMemo(() => new Set((sync?.failed || [])
        .filter((r) => r.op.kind === 'pay' || (r.op.kind === 'create' && !!r.op.payment))
        .map((r) => opOrderId(r.op))), [sync])

    const canPrepare = !!role && hasPermission(role, 'order:change_status', permissionOverrides)
    const canSell = !!role && hasPermission(role, 'order:create', permissionOverrides) && hasPermission(role, 'cash_register:open', permissionOverrides)

    // ── Borrador ──
    const snapshot = (): Draft => ({
        items: orderItems, name: customer.tableNumber, phone: customer.customerPhone, service: serviceType,
        address: customer.deliveryAddress, reference: customer.deliveryReference, payWith: customer.payWith,
    })
    const restore = useCallback((d: Draft | null) => {
        setOrderItems(d?.items || [])
        customer.setTableNumber(d?.name || '')
        customer.setCustomerPhone(d?.phone || '')
        customer.setDeliveryAddress(d?.address || '')
        customer.setDeliveryReference(d?.reference || '')
        customer.setPayWith(d?.payWith || '')
        customer.setSelectedCustomer(null)
        setServiceType(d?.service || 'takeaway')
        // Los «set» no cambian de identidad.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const draftKey = userId && businessId ? truckDraftKey(userId, businessId, branchId) : null
    const [restored, setRestored] = useState(false)
    const products = pos.products
    useEffect(() => {
        if (restored || pos.loading || !draftKey) return
        let saved: Draft | null = null
        try { saved = JSON.parse(localStorage.getItem(draftKey) || 'null') } catch { /* sin borrador */ }
        if (saved) {
            // Precios vigentes de la carta.
            const byId = new Map(products.map((p) => [p.id, p] as const))
            saved.items = saved.items.map((i) => ({ ...i, product: byId.get(i.product.id) || i.product }))
        }
        restore(saved)
        setRestored(true)
    }, [restored, pos.loading, draftKey, products, restore])
    useEffect(() => {
        if (!restored || !draftKey || addingTo) return
        try {
            if (orderItems.length || customer.tableNumber.trim()) localStorage.setItem(draftKey, JSON.stringify(snapshot()))
            else localStorage.removeItem(draftKey)
        } catch { /* sin almacenamiento */ }
    })

    // ── Número para llamar ──
    const numberKey = `gos.truck.call:${businessId}:${branchId}`
    const lastIssued = useCallback((): number => {
        try {
            const v = JSON.parse(localStorage.getItem(numberKey) || 'null') as { day: string; n: number } | null
            return v && v.day === new Date().toDateString() ? v.n : 0
        } catch { return 0 }
    }, [numberKey])
    const rememberNumber = useCallback((n: number) => {
        try { localStorage.setItem(numberKey, JSON.stringify({ day: new Date().toDateString(), n })) } catch { /* ignorar */ }
    }, [numberKey])
    const supabase = pos.supabase
    useEffect(() => {
        if (!businessId || !branchId || !isOnline()) return
        const since = new Date(); since.setHours(0, 0, 0, 0)
        void supabase.from('orders').select('call_number').eq('business_id', businessId).eq('branch_id', branchId)
            .gte('created_at', since.toISOString()).not('call_number', 'is', null).order('call_number', { ascending: false }).limit(1)
            .then(({ data }) => { const n = data?.[0]?.call_number; if (n && n > lastIssued()) rememberNumber(n) })
        // Una vez por sucursal.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [businessId, branchId])

    // ── Navegación ──
    const endAdding = () => {
        if (!addingTo) return
        setAddingTo(null)
        restore(stash.current)
        stash.current = null
    }
    const goQueue = () => { endAdding(); setView('queue'); setDetailOpen(false); setReceipt(null) }
    const openDetail = (id: string) => { endAdding(); setSelectedId(id); setDetailOpen(true); setView('queue'); setReceipt(null) }
    const newOrder = () => { endAdding(); setView('sell') }
    const addTo = (order: OpenOrder) => {
        stash.current = snapshot()
        restore(null)
        setAddingTo(order.id)
        setView('sell')
    }

    // ── Cobro y guardado ──
    const busy = useRef(false)
    const guard = async (fn: () => Promise<void>) => {
        if (busy.current) return
        busy.current = true
        try { await fn() } finally { busy.current = false }
    }
    /** El mismo intento usa siempre el mismo id: repetirlo no duplica. */
    const ids = useRef<{ key: string; order: string; payment: string }>({ key: '', order: '', payment: '' })
    const idsFor = (key: string) => {
        // Guardados en el equipo: si la pantalla se recarga a media venta, el reintento lleva el mismo id.
        const store = `gos.truck.ids:${userId}`
        if (ids.current.key !== key) {
            try {
                const saved = JSON.parse(localStorage.getItem(store) || 'null') as typeof ids.current | null
                if (saved?.key === key) ids.current = saved
            } catch { /* sin almacenamiento */ }
        }
        if (ids.current.key !== key) ids.current = { key, order: newId(), payment: newId() }
        try { localStorage.setItem(store, JSON.stringify(ids.current)) } catch { /* sin almacenamiento */ }
        return ids.current
    }

    const createDraft = async (tender: { method: PaymentMethod; received: number | null; reference: string } | null) => {
        if (!orderItems.length || !businessId || !pos.cashRegister) return null
        if (pos.discountAmount > 0 && !pos.discountReason.trim()) { toast.error('Escribe el motivo del descuento'); return null }
        const who = pos.customerFields()
        if (!who) return null
        if (serviceType === 'delivery' && !who.delivery_address) { toast.error('Falta la dirección de entrega'); return null }
        if (!(await pos.limitAllows())) return null
        const uid = await pos.getUserId()
        if (!uid) return null
        const { order: orderId, payment: paymentId } = idsFor('draft:' + orderItems.map((i) => i.lineId + i.quantity).join())
        const at = new Date().toISOString()
        const n = nextCallNumber(openOrders, lastIssued())
        const total = cents(pos.total) / 100
        const payment: PaymentRow | null = tender && total > 0 ? {
            id: paymentId, order_id: orderId, business_id: businessId, cash_register_id: pos.cashRegister.id, amount: total,
            method: tender.method, status: 'paid', paid_at: at, created_by: uid,
            cash_received: tender.received, reference: tender.reference.trim() || null,
        } : null
        const label = customer.tableNumber.trim()
        await pos.commit({
            kind: 'create', localFolio: '',
            order: {
                id: orderId, business_id: businessId, branch_id: branchId, status: 'OPEN', service_type: serviceType,
                table_number: label || null, ...who,
                subtotal_snapshot: pos.subtotal, discount_amount: pos.discountAmount, discount_reason: pos.discountReason.trim() || null,
                total_snapshot: total, created_by: uid, created_at: at,
                call_number: n, tracks_prep: true, queue_at: at,
            },
            items: pos.itemRows(orderId),
            payment,
        })
        rememberNumber(n)
        void rememberCustomerLocal(businessId, { name: who.customer_name, phone: who.customer_phone, address: who.delivery_address, reference: who.delivery_reference })
        restore(null)
        pos.setDiscountValue('')
        pos.setDiscountReason('')
        pos.setShowDiscountSection(false)
        void pos.loadOpenOrders()
        return { orderId, name: [n, label].filter(Boolean).join(' '), total }
    }

    const savePending = () => guard(async () => {
        const r = await createDraft(null)
        if (!r) return
        toast.success(`${r.name}: guardado por cobrar`)
        setView('queue'); setDetailOpen(false); setSelectedId(null)
    })

    /** Guarda lo nuevo en la cuenta que se está ampliando. */
    const saveAdded = () => guard(async () => {
        const order = openOrders.find((o) => o.id === addingTo)
        if (!order || !orderItems.length || !businessId) return
        await pos.commit({ kind: 'add_items', orderId: order.id, items: pos.itemRows(order.id), reopen: order.status === 'PAID' })
        toast.success(`Agregado a ${whoOf(order)}`)
        void pos.loadOpenOrders()
        openDetail(order.id)
    })

    const startPay = (t: PayTarget) => { endAdding(); setTarget(t); setView('pay') }

    /** `expected`: el importe que estaba en pantalla; si la cuenta cambió, no se cobra. */
    const confirmPay = (method: PaymentMethod, received: number | null, reference: string, expected: number) => guard(async () => {
        if (!pos.cashRegister) { toast.error('Abre el turno antes de cobrar'); return }
        let done: Receipt
        const changeOf = (total: number) => (received ? (cents(received) - cents(total)) / 100 : 0)
        if (target.type === 'draft') {
            if (cents(pos.total) !== cents(expected)) { toast.error('El total cambió. Revisa el importe.'); return }
            const r = await createDraft({ method, received, reference })
            if (!r) return
            done = { orderId: r.orderId, who: r.name, total: r.total, received, ready: false, change: changeOf(r.total) }
        } else {
            const order = openOrders.find((o) => o.id === target.id)
            if (!order || unknown.has(order.id)) return
            const due = balanceOf(order)
            if (!due || cents(due) !== cents(expected)) { toast.error('La cuenta cambió. Revisa el importe.'); return }
            const uid = await pos.getUserId()
            if (!uid) return
            const { payment: paymentId } = idsFor(`order:${order.id}:${order.paymentIds.length}:${cents(due)}`)
            await pos.commit({
                kind: 'pay', orderId: order.id, tracks: true,
                payment: {
                    id: paymentId, order_id: order.id, business_id: businessId!, cash_register_id: pos.cashRegister.id, amount: due,
                    method, status: 'paid', paid_at: new Date().toISOString(), created_by: uid,
                    cash_received: received, reference: reference.trim() || null,
                },
            })
            void pos.loadOpenOrders()
            done = { orderId: order.id, who: whoOf(order), total: due, received, ready: order.status === 'READY' || order.status === 'DELIVERED', change: changeOf(due) }
        }
        setReceipt(done)
        if (done.change > 0) { setView('paid'); return }
        setView('queue')
        setSelectedId(done.ready ? done.orderId : null)
        setDetailOpen(done.ready)
        toast.success(`Cobrado ${done.who}`)
    })

    // ── Preparar y entregar ──
    const focusNext = (leftId: string) => {
        const next = queue.preparing.find((o) => o.id !== leftId) || queue.waiting.find((o) => o.id !== leftId)
        setSelectedId(next ? next.id : null)
        setDetailOpen(false)
    }
    const start = (o: OpenOrder) => guard(async () => {
        await pos.commit({ kind: 'status', orderId: o.id, from: ['OPEN'], to: 'IN_PREP', at: new Date().toISOString() })
        setSelectedId(o.id)
        void pos.loadOpenOrders()
    })
    const ready = (o: OpenOrder) => guard(async () => {
        await pos.commit({ kind: 'status', orderId: o.id, from: ['IN_PREP'], to: 'READY', at: new Date().toISOString() })
        focusNext(o.id)
        void pos.loadOpenOrders()
        toast.success(`${whoOf(o)} listo`)
    })
    const deliver = (o: OpenOrder) => guard(async () => {
        await pos.commit({ kind: 'status', orderId: o.id, from: ['READY', 'DELIVERED'], to: 'DELIVERED', at: new Date().toISOString(), dispatch: o.service_type === 'delivery' })
        focusNext(o.id)
        setView('queue'); setReceipt(null)
        void pos.loadOpenOrders()
        toast.success(`Entregado ${whoOf(o)}`)
    })

    // ── Fila ──
    const [lastMove, setLastMove] = useState<{ a: string; b: string } | null>(null)
    const swap = (first: OpenOrder, second: OpenOrder) => guard(async () => {
        await pos.commit({ kind: 'queue_swap', orderId: first.id, at: arrivedAt(first), otherId: second.id, otherAt: arrivedAt(second) })
        setLastMove({ a: first.id, b: second.id })
        void pos.loadOpenOrders()
    })
    const move = (index: number, delta: -1 | 1) => {
        const a = queue.waiting[index], b = queue.waiting[index + delta]
        if (a && b) void swap(a, b)
    }
    const undoMove = () => {
        const a = queue.waiting.find((o) => o.id === lastMove?.a), b = queue.waiting.find((o) => o.id === lastMove?.b)
        if (a && b) void swap(a, b).then(() => setLastMove(null))
        else setLastMove(null)
    }

    return {
        pos, view, setView, queue, all, repeated, selected, detailOpen, setDetailOpen, openDetail, now,
        unknown, sync, canPrepare, canSell, addingOrder: openOrders.find((o) => o.id === addingTo) || null,
        newOrder, goQueue, addTo, savePending, saveAdded, startPay, target, confirmPay, receipt,
        start, ready, deliver, move, undoMove, lastMove, restored,
    }
}

export type Truck = ReturnType<typeof useTruck>
