'use client'

import { useState } from 'react'
import { SearchInput, normalizeSearch } from '@/components/ui/Field'
import { Badge, EmptyState, LoadingState } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Chips } from '@/components/ui/Data'
import { isPaidOrder } from '@/lib/offline/pos-ops'
import { OpenOrderCard } from './OpenOrderCard'
import { SyncStatus } from './SyncStatus'
import { VISIBLE_ORDERS, type OpenOrder } from './model'
import type { PosController } from './usePosController'

type Filter = 'all' | 'unpaid' | 'ready' | 'delivery'
const FILTERS: Record<Filter, (o: OpenOrder) => boolean> = {
    all: () => true,
    unpaid: (o) => !isPaidOrder(o),
    ready: (o) => o.status === 'READY',
    delivery: (o) => o.service_type === 'delivery',
}

/** Cuentas abiertas: filtros por lo que toca hacer (cobrar, entregar, enviar) y búsqueda. */
export function AccountsPanel({ pos }: { pos: PosController }) {
    const { openOrders, loadingOpenOrders, realtimeStatus, canPrint, online } = pos
    const [filter, setFilter] = useState<Filter>('all')
    const [search, setSearch] = useState('')
    const [showAll, setShowAll] = useState(false)
    const q = normalizeSearch(search.trim())
    const shown = openOrders.filter((o) => FILTERS[filter](o)
        && (!q || normalizeSearch(`${o.table_number ?? ''} ${o.folio ?? ''} ${o.customer_name ?? ''} ${o.customer_phone ?? ''}`).includes(q)))
    const count = (f: Filter) => openOrders.filter(FILTERS[f]).length
    const rt = realtimeStatus === 'live' ? 'En vivo' : realtimeStatus === 'connecting' ? 'Conectando…' : 'Actualizando cada 10 s'

    return (
        <div className={`pos-open-sidebar till-accounts${pos.mobileTab === 'open-orders' ? ' pos-tab-active' : ''}`}>
            <div className="till-accounts__head">
                <div className="till-accounts__title">
                    <h2>{pos.kitchenEnabled ? 'Órdenes abiertas' : 'Cuentas abiertas'}</h2>
                    <span className={`till-dot till-dot--${realtimeStatus}`} title={rt} role="img" aria-label={rt} />
                    {pos.branchCount > 1 && pos.branch && <Badge tone="neutral">{pos.branch.name}</Badge>}
                    {pos.canTogglePrint && (
                        <Button size="sm" variant={canPrint ? 'secondary' : 'danger-tinted'} leadingIcon="printer" onClick={pos.togglePrinting} disabled={pos.togglingPrint} aria-pressed={pos.printEnabled}>
                            {!online ? 'Sin impresión' : pos.printEnabled ? 'Imprimir: Sí' : 'Imprimir: No'}
                        </Button>
                    )}
                    <SyncStatus online={online} variant="inline" />
                </div>
                {openOrders.length > 0 && (
                    <>
                        <SearchInput value={search} onChange={setSearch} placeholder="Buscar cuenta, folio o teléfono" label="Buscar entre las cuentas abiertas" />
                        <Chips<Filter> label="Filtrar cuentas" value={filter} onChange={setFilter}
                            options={[{ value: 'all', label: 'Todas', count: openOrders.length }, { value: 'unpaid', label: 'Por cobrar', count: count('unpaid') },
                                { value: 'ready', label: 'Listas', count: count('ready') }, { value: 'delivery', label: 'Domicilio', count: count('delivery') }]} />
                    </>
                )}
            </div>
            <div className="till-accounts__body">
                {loadingOpenOrders ? <LoadingState label="Cargando cuentas…" />
                    : openOrders.length === 0 ? (
                        <EmptyState compact icon="receipt" title={pos.kitchenEnabled ? 'No hay órdenes abiertas' : 'No hay cuentas abiertas'}
                            description="Aparecen aquí cuando las envías a cocina o las guardas sin cobrar." />
                    ) : shown.length === 0 ? (
                        <EmptyState compact icon="search" title="Sin resultados" description="Ninguna cuenta abierta coincide con el filtro." />
                    ) : (
                        <div className="till-accounts__grid">
                            {/* Muchas cuentas: se dibujan las más recientes (el iPad antiguo se pone lento con decenas) */}
                            {(showAll || q ? shown : shown.slice(0, VISIBLE_ORDERS)).map((o) => (
                                <OpenOrderCard key={o.id} order={o} selected={pos.editingOrderId === o.id} tick={pos.slaTick}
                                    waEnabled={!!pos.customer.waState?.enabled} resending={pos.resendingId === o.id} sent={pos.sentId === o.id}
                                    processing={pos.processing} canPrint={canPrint} canCancel={pos.canCancel} pickupAsk={pos.pickupPoints.length > 0} actions={pos.cardActions} />
                            ))}
                        </div>
                    )}
                {!loadingOpenOrders && !showAll && !q && shown.length > VISIBLE_ORDERS && (
                    <Button variant="secondary" block leadingIcon="chevronDown" onClick={() => setShowAll(true)}>
                        Ver las {shown.length - VISIBLE_ORDERS} restantes
                    </Button>
                )}
            </div>
        </div>
    )
}
