'use client'

import Link from 'next/link'
import { Icon } from '@/components/ui/Icon'
import { useBusiness } from '@/lib/context/BusinessContext'
import { hasPermission } from '@/lib/permissions'

export type SalesTab = 'sell' | 'orders' | 'cash'

/**
 * Las tres pantallas de venta: Vender · Pedidos · Caja. En teléfono van abajo, al alcance del pulgar.
 * Desde Caja son enlaces: lo que se estaba capturando queda guardado y al volver sigue ahí.
 */
export function SalesTabs({ active, count, onSelect }: { active: SalesTab; count?: number; onSelect?: (tab: 'sell' | 'orders') => void }) {
    const { role, permissionOverrides } = useBusiness()
    const canSell = !!role && hasPermission(role, 'order:create', permissionOverrides)
    const canCash = !!role && hasPermission(role, 'cash_register:open', permissionOverrides)
    const items: { id: SalesTab; label: string; icon: 'pos' | 'receipt' | 'banknote'; href: string; show: boolean }[] = [
        { id: 'sell', label: 'Vender', icon: 'pos', href: '/dashboard/pos', show: canSell },
        { id: 'orders', label: 'Pedidos', icon: 'receipt', href: '/dashboard/pos?view=orders', show: canSell },
        { id: 'cash', label: 'Caja', icon: 'banknote', href: '/dashboard/cash', show: canCash },
    ]
    return (
        <nav className={`sv-tabs${onSelect ? '' : ' sv-tabs--page'}`} aria-label="Ventas">
            {items.filter((i) => i.show).map((i) => {
                const inner = (
                    <>
                        <Icon name={i.icon} size={20} />
                        <span>{i.label}</span>
                        {i.id === 'orders' && !!count && <span className="sv-tabs__count">{count}</span>}
                    </>
                )
                const cls = `sv-tabs__item${active === i.id ? ' is-active' : ''}`
                return onSelect && i.id !== 'cash' ? (
                    <button key={i.id} type="button" className={cls} aria-current={active === i.id ? 'page' : undefined} onClick={() => onSelect(i.id as 'sell' | 'orders')}>{inner}</button>
                ) : (
                    <Link key={i.id} href={i.href} className={cls} aria-current={active === i.id ? 'page' : undefined}>{inner}</Link>
                )
            })}
        </nav>
    )
}
