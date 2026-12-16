'use client'

// Pedidos que llegan por el bot de WhatsApp. Cuando un cliente confirma su resumen aparece aquí una notificación con
// forma de chat y suena hasta que el cajero la atiende. «Aceptar» crea la orden en la cola; «Rechazar» avisa al cliente.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Badge } from '@/components/ui/Feedback'
import { subscribeWithSession } from '@/lib/supabase/realtime'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'
import { armChime, playChime } from '@/lib/pos/chime'
import { formatPhone } from '@/lib/whatsapp/phone'
import type { LocalOrder } from '@/lib/offline/pos-ops'

type WaItem = { product_id: string; name: string; price: number; quantity: number; notes: string }
type WaRequest = {
    id: string
    phone: string
    customer_name: string | null
    service_type: 'delivery' | 'pickup'
    address: string | null
    location_lat: number | null
    location_lng: number | null
    pay_with: number | null
    source: 'bot' | 'web' | null
    pickup_point: string | null
    delivery_reference: string | null
    items: WaItem[]
    total: number
    created_at: string
}

const COLUMNS = 'id, phone, customer_name, service_type, address, location_lat, location_lng, pay_with, source, pickup_point, delivery_reference, items, total, created_at'
const REPEAT_MS = 9_000
const money = (n: number) => `$${Number(n).toFixed(2)}`

function minutesAgo(iso: string): string {
    const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000))
    return mins < 1 ? 'ahora' : mins < 60 ? `hace ${mins} min` : `hace ${Math.floor(mins / 60)} h`
}

/** Suena un toque suave cuando una orden de la cola fue actualizada por el cliente desde WhatsApp. */
export function useWaUpdateChime(orders: LocalOrder[], onUpdated?: (o: LocalOrder) => void) {
    const seen = useRef<Map<string, string> | null>(null)
    useEffect(() => {
        const next = new Map<string, string>()
        for (const o of orders) if (o.wa_changed && o.wa_changed_at) next.set(o.id, o.wa_changed_at)
        const prev = seen.current
        seen.current = next
        if (!prev) return // primera carga: se pintan de color, pero no suenan
        const fresh = orders.filter(o => o.wa_changed && o.wa_changed_at && prev.get(o.id) !== o.wa_changed_at)
        if (fresh.length === 0) return
        playChime('update')
        fresh.forEach(o => onUpdated?.(o))
    }, [orders, onUpdated])
}

export function WaOrderInbox({ supabase, businessId, branchId, pickupPoints, onAccepted, variant = 'strip' }: {
    /** 'bar': botón compacto en la barra de «Mi fila». 'strip': franja sobre el punto de venta. Nunca tapa controles. */
    variant?: 'strip' | 'bar'
    supabase: SupabaseClient
    businessId: string
    /** Sucursal donde se acepta: la orden queda ahí. */
    branchId?: string | null
    /** Puntos para recoger abiertos hoy: en pedidos para recoger, se elige uno al aceptar. */
    pickupPoints: { id: string; name: string }[]
    /** Se llama al aceptar: el POS vuelve a leer la cola para mostrar la orden nueva. */
    onAccepted: () => void
}) {
    const toast = useToast()
    const [pending, setPending] = useState<WaRequest[]>([])
    const [open, setOpen] = useState(false)
    const [busyId, setBusyId] = useState<string | null>(null)
    const [rejecting, setRejecting] = useState<string | null>(null)
    const [reason, setReason] = useState('')
    const [, setTick] = useState(0)
    const aliveRef = useRef(true)

    useEffect(() => { armChime() }, [])
    useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false } }, [])

    const load = useCallback(async () => {
        const { data, error } = await supabase.from('wa_orders').select(COLUMNS)
            .eq('business_id', businessId).eq('status', 'pending').order('created_at', { ascending: true })
        if (!error && aliveRef.current) setPending((data as unknown as WaRequest[]) || [])
    }, [supabase, businessId])

    useEffect(() => {
        const t = setTimeout(() => { void load() }, 0)
        const channel = supabase.channel(`wa-orders-${businessId}`)
            .on('postgres_changes', { event: '*', schema: 'public', table: 'wa_orders', filter: `business_id=eq.${businessId}` }, () => { void load() })
        const close = subscribeWithSession(supabase, channel)
        // Red de seguridad por si el tiempo real se cae: una lectura al volver a la pantalla y una por minuto.
        const onVisible = () => { if (!document.hidden) void load() }
        document.addEventListener('visibilitychange', onVisible)
        const poll = setInterval(() => { void load(); setTick(n => n + 1) }, 60_000)
        return () => {
            clearTimeout(t)
            clearInterval(poll)
            document.removeEventListener('visibilitychange', onVisible)
            close()
        }
    }, [supabase, businessId, load])

    // Suena al llegar y se repite mientras haya solicitudes sin atender.
    const key = pending.map(p => p.id).join(',')
    useEffect(() => {
        if (!key) return
        playChime('order')
        const t = setInterval(() => playChime('order'), REPEAT_MS)
        return () => clearInterval(t)
    }, [key])

    // Si ya no queda ninguna, se cierra la ventana.
    const shown = open && pending.length > 0

    const decide = async (req: WaRequest, action: 'accept' | 'reject', pickupPoint?: string) => {
        setBusyId(req.id)
        try {
            const r = await fetch('/api/whatsapp/orders', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: req.id, action, reason: action === 'reject' ? reason : undefined, pickupPoint, branchId: branchId || undefined }),
            })
            const d = await r.json().catch(() => ({}))
            if (!r.ok || !d.ok) {
                toast.error(d.error || 'No se pudo completar. Intenta de nuevo.')
                void load()
            } else if (action === 'accept') {
                toast.success(`Pedido ${d.folio || ''} en la cola`.replace('  ', ' '))
                onAccepted()
            } else {
                toast.success('Pedido rechazado. Se le avisó al cliente.')
            }
        } catch {
            toast.error('Sin conexión. Intenta de nuevo.')
        }
        setBusyId(null); setRejecting(null); setReason('')
        await load()
    }

    if (pending.length === 0) return null
    const first = pending[0]
    const who = first.customer_name || formatPhone(first.phone)

    return (
        <>
            {variant === 'bar' ? (
                <button type="button" className="tk-bar__wa" onClick={() => setOpen(true)} aria-label={`${pending.length} por aceptar en WhatsApp`}>
                    WhatsApp <span className="num">{pending.length}</span>
                </button>
            ) : <button type="button" className="wa-inbox" onClick={() => setOpen(true)} aria-label={`Pedido nuevo por WhatsApp de ${who}. Toca para verlo`}>
                <span className="wa-inbox__icon" aria-hidden="true"><Icon name="message" size={24} /></span>
                <span className="wa-inbox__text">
                    <span className="wa-inbox__title">{pending.length > 1 ? `${pending.length} pedidos por WhatsApp` : 'Pedido nuevo por WhatsApp'}</span>
                    <span className="wa-inbox__sub">{who} · {money(first.total)}{pending.length > 1 ? ' y más' : ''}</span>
                </span>
                <span className="wa-inbox__cta">Ver</span>
            </button>}

            <Modal open={shown} onClose={() => setOpen(false)} title="Pedidos por WhatsApp"
                description="Acepta el pedido para meterlo a la cola. Al cliente se le avisa por el mismo chat." size="md">
                <div className="wa-req-list">
                    {pending.map(req => {
                        const change = req.pay_with != null ? Number(req.pay_with) - Number(req.total) : null
                        return (
                            <div key={req.id} className="wa-req">
                                <div className="wa-req__head">
                                    <span className="wa-req__who">
                                        <span className="wa-req__name">{req.customer_name || 'Cliente'}</span>
                                        <span className="wa-req__phone">{formatPhone(req.phone)} · {minutesAgo(req.created_at)}</span>
                                    </span>
                                    <span className="wa-req__badges">
                                        {req.source === 'web' && <Badge tone="neutral">Desde la página</Badge>}
                                        <Badge tone={req.service_type === 'delivery' ? 'info' : 'accent'}>
                                            {req.service_type === 'delivery' ? 'A domicilio' : 'Para recoger'}
                                        </Badge>
                                    </span>
                                </div>

                                {req.service_type === 'delivery' && (req.address || req.location_lat != null) && (
                                    <p className="wa-req__line">
                                        <Icon name="pin" size={16} />
                                        <span>
                                            {req.address || 'Ubicación enviada por el cliente'}
                                            {req.location_lat != null && req.location_lng != null && (
                                                <> · <a className="wa-req__link" href={`https://maps.google.com/?q=${Number(req.location_lat)},${Number(req.location_lng)}`} target="_blank" rel="noopener noreferrer">Abrir mapa</a></>
                                            )}
                                        </span>
                                    </p>
                                )}

                                {req.service_type === 'delivery' && req.delivery_reference && (
                                    <p className="wa-req__line"><Icon name="message" size={16} /><span>Referencia: {req.delivery_reference}</span></p>
                                )}
                                {req.service_type === 'pickup' && req.pickup_point && (
                                    <p className="wa-req__line"><Icon name="pin" size={16} /><span>Recoge en <strong>{req.pickup_point}</strong></span></p>
                                )}

                                <ul className="wa-req__items">
                                    {(req.items || []).map((it, i) => (
                                        <li key={i}>
                                            <span className="wa-req__qty">{it.quantity}×</span>
                                            <span className="wa-req__itemname">{it.name}{it.notes ? <em className="wa-req__note"> ({it.notes})</em> : null}</span>
                                            <span className="wa-req__amount">{money(it.price * it.quantity)}</span>
                                        </li>
                                    ))}
                                </ul>

                                <div className="wa-req__total"><span>Total</span><strong>{money(req.total)}</strong></div>
                                {req.pay_with != null && Number(req.pay_with) > 0 && (
                                    <p className="wa-req__line">
                                        <Icon name="banknote" size={16} />
                                        <span>Paga con {money(Number(req.pay_with))}{change != null && change > 0 ? ` · cambio ${money(change)}` : ''}</span>
                                    </p>
                                )}

                                {rejecting === req.id ? (
                                    <div className="wa-req__reject">
                                        <Input value={reason} maxLength={120} placeholder="Motivo para el cliente (opcional)" onChange={e => setReason(e.target.value)} aria-label="Motivo del rechazo" />
                                        <div className="wa-req__actions">
                                            <Button variant="secondary" onClick={() => { setRejecting(null); setReason('') }} disabled={busyId === req.id}>Volver</Button>
                                            <Button variant="danger" loading={busyId === req.id} onClick={() => decide(req, 'reject')}>Rechazar pedido</Button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="wa-req__actions">
                                        <Button variant="danger-tinted" onClick={() => setRejecting(req.id)} disabled={busyId !== null}>Rechazar</Button>
                                        {req.service_type === 'pickup' && !req.pickup_point && pickupPoints.length > 1 ? (
                                            <>
                                                <Button variant="secondary" loading={busyId === req.id} disabled={busyId !== null} onClick={() => decide(req, 'accept')}>Aceptar y avisar después</Button>
                                                {pickupPoints.map(p => (
                                                    <Button key={p.id} variant="success" leadingIcon="check" disabled={busyId !== null} onClick={() => decide(req, 'accept', p.id)}>Aceptar · recoge en {p.name}</Button>
                                                ))}
                                            </>
                                        ) : (
                                            <Button variant="success" leadingIcon="check" loading={busyId === req.id} disabled={busyId !== null && busyId !== req.id} onClick={() => decide(req, 'accept')}>Aceptar pedido</Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
            </Modal>
        </>
    )
}
