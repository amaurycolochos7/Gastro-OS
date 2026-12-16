'use client'

// Barra del modo Food truck. En «Mi fila» la arma la pantalla; en Caja, Historial y demás, el AppShell.
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useState, type ReactNode } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { useBusiness } from '@/lib/context/BusinessContext'
import { visibleGroups } from '@/lib/navigation'
import { useTruckMode } from '@/lib/truck/mode'

export function TruckBar({ children, right }: { children?: ReactNode; right?: ReactNode }) {
    return (
        <header className="tk-bar">
            {children}
            <span className="tk-bar__gap" />
            {right}
        </header>
    )
}

/** Mi fila · Caja · Historial · Más (según permisos). */
export function TruckNav({ count, onQueue, onLogout }: { count?: number; onQueue?: () => void; onLogout?: () => void }) {
    const pathname = usePathname() || ''
    const router = useRouter()
    const { role, permissionOverrides, kitchenEnabled, businessName } = useBusiness()
    const { set } = useTruckMode()
    const [more, setMore] = useState(false)
    if (!role) return null
    const items = visibleGroups({ role, kitchenEnabled, overrides: permissionOverrides }).flatMap((g) => g.items)
    // Vender, cocina y la propia fila ya están en «Mi fila».
    const hidden = ['/dashboard/truck', '/dashboard/cash', '/dashboard/orders', '/dashboard/pos', '/dashboard/kitchen']
    const rest = items.filter((i) => hidden.indexOf(i.href) < 0)
    const can = (href: string) => items.some((i) => i.href === href)
    const tab = (href: string) => `tk-bar__tab${pathname === href ? ' is-active' : ''}`

    return (
        <>
            <span className="tk-bar__brand">{businessName}</span>
            <nav className="tk-bar__tabs" aria-label="Principal">
                {onQueue ? (
                    <button type="button" className="tk-bar__tab is-active" onClick={onQueue}>Mi fila{count ? <span className="num">{count}</span> : null}</button>
                ) : (
                    <Link className={tab('/dashboard/truck')} href="/dashboard/truck">Mi fila</Link>
                )}
                {can('/dashboard/cash') && <Link className={tab('/dashboard/cash')} href="/dashboard/cash">Caja</Link>}
                {can('/dashboard/orders') && <Link className={`${tab('/dashboard/orders')} tk-bar__tab--wide`} href="/dashboard/orders">Historial</Link>}
                <button type="button" className="tk-bar__tab" aria-haspopup="dialog" onClick={() => setMore(true)}>Más</button>
            </nav>
            <Modal open={more} onClose={() => setMore(false)} title="Más" size="sm">
                <ul className="tk-more">
                    {can('/dashboard/orders') && <li><Link href="/dashboard/orders" onClick={() => setMore(false)}>Historial</Link></li>}
                    {rest.map((i) => <li key={i.href}><Link href={i.href} onClick={() => setMore(false)}>{i.label}</Link></li>)}
                    <li><button type="button" onClick={() => { set(false); setMore(false); router.push('/dashboard') }}>Salir del modo Food truck</button></li>
                    {onLogout && <li><button type="button" onClick={() => { setMore(false); onLogout() }}>Cerrar sesión</button></li>}
                </ul>
            </Modal>
        </>
    )
}
