'use client'

// Punto de venta, una sola pantalla: pedidos, carta y cuenta. Estado y reglas en usePosController.
// Mostrador, restaurante y food truck usan lo mismo: lo que cambia (mesas, cocina) es configuración.
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { EmptyState, LoadingState } from '@/components/ui/Feedback'
import { money } from '@/lib/pos/queue'
import { hasPermission } from '@/lib/permissions'
import { useBusiness } from '@/lib/context/BusinessContext'
import { usePosController } from './usePosController'
import { QueuePanel } from './QueuePanel'
import { MenuPanel } from './MenuPanel'
import { TicketPanel } from './TicketPanel'
import { ItemSheet } from './ItemSheet'
import { OrderSheet } from './OrderSheet'
import { PaymentSheet } from './PaymentSheet'
import { SaleDone } from './SaleDone'
import { PosDialogs } from './PosDialogs'
import { EditDialogs } from './EditDialogs'
import { SyncStatus } from './SyncStatus'
import { WaOrderInbox } from './WaOrderInbox'

export default function POSPage() {
    const pos = usePosController()
    const { businessId, branchId, openOrders, view, setView, supabase, pickupPoints, loadOpenOrders } = pos
    const [moreId, setMoreId] = useState<string | null>(null)
    const { role, permissionOverrides } = useBusiness()
    const canCash = !!role && hasPermission(role, 'cash_register:open', permissionOverrides)

    // El menú lateral, estando ya aquí, cambia de vista sin recargar.
    useEffect(() => {
        const sell = () => setView('sell')
        const orders = () => setView('accounts')
        window.addEventListener('gos:view-sell', sell)
        window.addEventListener('gos:view-orders', orders)
        return () => { window.removeEventListener('gos:view-sell', sell); window.removeEventListener('gos:view-orders', orders) }
    }, [setView])

    // Enlaces desde Caja o el historial: ?view=orders y ?edit=<pedido>.
    const linked = useRef(false)
    const [backToClose, setBackToClose] = useState(false)
    useEffect(() => {
        if (linked.current || pos.loading || !businessId) return
        const q = new URLSearchParams(window.location.search)
        const edit = q.get('edit')
        if (edit && pos.loadingOpenOrders) return
        linked.current = true
        if (q.get('view') === 'orders') setView('accounts')
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (q.get('back') === 'close') setBackToClose(true)
        if (edit) void pos.editById(edit)
        if (edit || q.get('view')) window.history.replaceState(null, '', '/dashboard/pos')
    }, [pos, businessId, setView])

    if (pos.loading) return <LoadingState label="Cargando punto de venta…" />

    if (pos.noOfflineData) {
        return <EmptyState icon="wifiOff" title="Sin conexión"
            description="Este dispositivo todavía no guardó el menú. Conéctalo a internet una vez y después el punto de venta funciona aunque se vaya."
            actions={<Button variant="primary" size="lg" onClick={() => pos.loadData()}>Reintentar</Button>} />
    }

    // Teléfono: una columna a la vez. En pantallas anchas se ven las tres y esto no cambia nada.
    const shown = view === 'accounts' ? 'orders' : pos.mobileTab === 'builder' ? 'ticket' : 'menu'

    return (
        <div className={`pv pv--${shown}`}>
            <header className="pv-top">
                <b>{pos.businessName}{pos.branchCount > 1 && pos.branch ? ` · ${pos.branch.name}` : ''}</b>
                <nav className="pv-switch" aria-label="Venta">
                    <button type="button" aria-current={shown !== 'orders' ? 'page' : undefined} onClick={() => setView('sell')}>Vender</button>
                    <button type="button" aria-current={shown === 'orders' ? 'page' : undefined} onClick={() => setView('accounts')}>Pedidos {openOrders.length}</button>
                </nav>
                <SyncStatus online={pos.online} variant="inline" />
                {canCash && <Link className="pv-top-btn" href="/dashboard/cash"><Icon name="banknote" size={20} /><span>Caja</span></Link>}
                <button type="button" className="pv-top-btn" onClick={() => window.dispatchEvent(new Event('gos:open-menu'))} aria-haspopup="dialog"><Icon name="menu" size={20} /><span>Menú</span></button>
            </header>
            {/* Los pedidos de WhatsApp avisan en una franja: no tapan ni borran lo que se está capturando. */}
            {businessId && <WaOrderInbox supabase={supabase} businessId={businessId} branchId={branchId} pickupPoints={pickupPoints} onAccepted={loadOpenOrders} />}
            {backToClose && <Link className="pv-back" href="/dashboard/cash?close=1">‹ Volver al arqueo</Link>}
            <div className="pv-cols">
                <QueuePanel pos={pos} onMore={setMoreId} />
                <MenuPanel pos={pos} />
                <TicketPanel pos={pos} onMore={setMoreId} />
            </div>
            <div className="pv-bar">
                <button type="button" className="pv-big pv-big--dark" disabled={!pos.itemCount && !pos.editing} onClick={() => pos.setMobileTab('builder')}>
                    {pos.itemCount || pos.editing
                        ? `${pos.editing ? `Ver pedido ${pos.editing.label}` : 'Ver pedido'} · ${pos.itemCount} · ${money(pos.total)}`
                        : 'Toca un producto'}
                </button>
            </div>
            <ItemSheet pos={pos} />
            <OrderSheet pos={pos} id={moreId} onClose={() => setMoreId(null)} />
            <PaymentSheet pos={pos} />
            <SaleDone pos={pos} />
            <PosDialogs pos={pos} />
            <EditDialogs pos={pos} />
            {/* Confirmación breve abajo: no tapa ni bloquea, se va sola. */}
            <p className={`pv-said${pos.said ? ' is-on' : ''}`} role="status">{pos.said}</p>
        </div>
    )
}
