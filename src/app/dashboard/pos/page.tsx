'use client'

// Punto de venta: Vender · Pedidos · Caja. Estado y reglas en usePosController; aquí la disposición.
// Mostrador, restaurante y food truck usan lo mismo: lo que cambia (mesas, cocina) es configuración.
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'
import { EmptyState, LoadingState } from '@/components/ui/Feedback'
import { SalesTabs } from '@/components/layout/SalesTabs'
import { usePosController } from './usePosController'
import { CatalogPanel } from './CatalogPanel'
import { TicketPanel } from './TicketPanel'
import { OrdersBoard } from './OrdersBoard'
import { PaymentSheet } from './PaymentSheet'
import { SaleDone } from './SaleDone'
import { PosDialogs } from './PosDialogs'
import { EditDialogs } from './EditDialogs'
import { SyncStatus } from './SyncStatus'
import { WaOrderInbox } from './WaOrderInbox'

export default function POSPage() {
    const pos = usePosController()
    const { businessId, branchId, openOrders, view, setView, supabase, pickupPoints, loadOpenOrders } = pos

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

    return (
        <div className={`sv sv--${view === 'sell' ? 'sell' : 'orders'}`}>
            <SalesTabs active={view === 'sell' ? 'sell' : 'orders'} count={openOrders.length}
                onSelect={(t) => setView(t === 'sell' ? 'sell' : 'accounts')} />
            {/* Los pedidos de WhatsApp avisan en una franja: no tapan ni borran lo que se está capturando. */}
            {businessId && <WaOrderInbox supabase={supabase} businessId={businessId} branchId={branchId} pickupPoints={pickupPoints} onAccepted={loadOpenOrders} />}
            {backToClose && <Link className="sv-back" href="/dashboard/cash?close=1">‹ Volver al arqueo</Link>}
            <SyncStatus online={pos.online} variant="float" />
            {view === 'sell' ? (
                <div className={`sv-sell sv-sell--${pos.mobileTab}`}>
                    <CatalogPanel pos={pos} />
                    <TicketPanel pos={pos} />
                </div>
            ) : <OrdersBoard pos={pos} />}
            <PaymentSheet pos={pos} />
            <SaleDone pos={pos} />
            <PosDialogs pos={pos} />
            <EditDialogs pos={pos} />
        </div>
    )
}
