'use client'

// Punto de venta. Estado y reglas en usePosController; aquí solo la disposición:
// vender (catálogo + orden) o revisar cuentas, con la orden y el cobro siempre a la mano.
import { Button, ButtonLink } from '@/components/ui/Button'
import { EmptyState, LoadingState } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { usePosController } from './usePosController'
import { CatalogPanel } from './CatalogPanel'
import { TicketPanel } from './TicketPanel'
import { AccountsPanel } from './AccountsPanel'
import { PaymentSheet } from './PaymentSheet'
import { SaleDone } from './SaleDone'
import { PosDialogs } from './PosDialogs'
import { SyncStatus } from './SyncStatus'
import { WaOrderInbox } from './WaOrderInbox'

export default function POSPage() {
    const pos = usePosController()
    const { businessId, branchId, openOrders, view, setView, mobileTab, setMobileTab, itemCount, supabase, pickupPoints, loadOpenOrders } = pos

    if (pos.loading) return <LoadingState label="Cargando punto de venta…" />

    if (pos.noOfflineData) {
        return <EmptyState icon="wifiOff" title="Sin conexión"
            description="Este dispositivo todavía no guardó el menú. Conéctalo a internet una vez y después el punto de venta funciona aunque se vaya."
            actions={<Button variant="primary" size="lg" onClick={() => pos.loadData()}>Reintentar</Button>} />
    }

    // Aunque no haya turno, los pedidos de WhatsApp avisan (se pueden aceptar y cobrar al abrir turno)
    const inbox = businessId && <WaOrderInbox supabase={supabase} businessId={businessId} branchId={branchId} pickupPoints={pickupPoints} onAccepted={loadOpenOrders} />

    if (!pos.cashRegister) {
        return (
            <>
                {inbox}
                <EmptyState icon="banknote" title="Sin turno abierto" description="Abre tu turno de caja para poder cobrar."
                    actions={<ButtonLink href="/dashboard/cash" variant="primary" size="lg">Ir a Caja</ButtonLink>} />
            </>
        )
    }

    const accountsLabel = pos.kitchenEnabled ? 'Órdenes' : 'Cuentas'
    return (
        <div className="pos-wrap">
        {inbox}
        <div className={`pos-layout-v2 till till--${view}`}>
            <SyncStatus online={pos.online} variant="float" />
            {/* Tablet y escritorio: cambiar entre vender y cuentas */}
            <div className="till-bar" role="group" aria-label="Vista">
                <Button variant={view === 'sell' ? 'tinted' : 'plain'} leadingIcon="pos" aria-pressed={view === 'sell'} onClick={() => setView('sell')}>Vender</Button>
                <Button variant={view === 'accounts' ? 'tinted' : 'plain'} leadingIcon="receipt" aria-pressed={view === 'accounts'} className="till-bar__accounts" onClick={() => setView('accounts')}>
                    {accountsLabel} abiertas{openOrders.length > 0 && <span className="till-count">{openOrders.length}</span>}
                </Button>
                <span className="till-bar__spacer" />
                <ButtonLink href="/dashboard/cash" variant="plain">Caja</ButtonLink>
            </div>
            <CatalogPanel pos={pos} />
            <TicketPanel pos={pos} />
            <AccountsPanel pos={pos} />

            <nav className="pos-tabs-mobile" aria-label="Secciones del punto de venta">
                {([['catalog', 'grid', 'Productos', 0], ['builder', 'receipt', 'Orden', itemCount], ['open-orders', 'list', accountsLabel, openOrders.length]] as const).map(([id, icon, label, n]) => (
                    <button key={id} type="button" className={`pos-tab${mobileTab === id ? ' active' : ''}`} onClick={() => setMobileTab(id)}>
                        <Icon name={icon} size={20} />
                        {label}
                        {n > 0 && <span className="pos-tab-badge">{n}</span>}
                    </button>
                ))}
            </nav>

            <PaymentSheet pos={pos} />
            <SaleDone pos={pos} />
            <PosDialogs pos={pos} />
        </div>
        </div>
    )
}
