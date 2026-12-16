'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { signOutHere } from '@/lib/auth/session-backup'
import { useDialog } from '@/lib/context/DialogContext'
import { Icon } from '@/components/ui/Icon'
import { FullscreenButton } from '@/app/dashboard/components/FullscreenButton'
import { InstallAppButton } from '@/app/dashboard/components/InstallAppButton'
import { OfflineReadyButton } from '@/app/dashboard/components/OfflineReadyButton'
import { clearOfflineCopies } from '@/app/dashboard/components/OfflineSupport'
import { getSyncState } from '@/lib/offline/outbox'
import { RequireAccess } from './RequireAccess'
import { BranchSwitcher } from './BranchSwitcher'
import { useBusiness } from '@/lib/context/BusinessContext'
import { OfflineBanner } from './OfflineBanner'
import { TruckBar, TruckNav } from './TruckBar'
import { useTruckMode } from '@/lib/truck/mode'
import { ROLE_LABEL, WORKSPACE_ROUTES, visibleGroups, type NavItem } from '@/lib/navigation'
import type { Role } from '@/lib/types'

const RAIL_KEY = 'gastroos.sidebar.rail'
/** iPad horizontal: segundos sin tocar el menú desplegado antes de que se esconda. */
const AUTO_HIDE_MS = 6000

function isActive(pathname: string, href: string) {
    if (href === '/dashboard') return pathname === '/dashboard'
    // /dashboard/menu no debe quedar activo en /dashboard/menu/recipes
    if (href === '/dashboard/menu') return pathname === '/dashboard/menu'
    return pathname === href || pathname.startsWith(href + '/')
}

/**
 * Estructura del dashboard: barra lateral agrupada (escritorio), riel con
 * etiquetas (tablet 769–1180 px), barra superior + cajón (móvil). Ver styles/layouts/shell.css.
 */
export function AppShell({
    businessName,
    role,
    kitchenEnabled,
    permissionOverrides,
    isPlatformAdmin,
    children,
}: {
    businessName: string
    role: Role
    kitchenEnabled: boolean
    permissionOverrides?: Record<string, string[]> | null
    isPlatformAdmin?: boolean
    children: ReactNode
}) {
    const pathname = usePathname() || ''
    const router = useRouter()
    const { confirm } = useDialog()
    const { branchName, branchCount } = useBusiness()
    const [drawerOpen, setDrawerOpen] = useState(false)
    const [rail, setRail] = useState(false)
    const navRef = useRef<HTMLElement>(null)
    const sidebarRef = useRef<HTMLElement>(null)

    // El elemento activo siempre queda a la vista dentro del menú lateral (si el menú
    // es más alto que la pantalla). Cálculo manual: Safari 12 no admite opciones en scrollIntoView.
    useEffect(() => {
        const nav = navRef.current
        const el = nav && nav.querySelector<HTMLElement>('[aria-current="page"]')
        if (!nav || !el) return
        const top = el.offsetTop - nav.offsetTop
        if (top < nav.scrollTop || top + el.offsetHeight > nav.scrollTop + nav.clientHeight) {
            nav.scrollTop = Math.max(0, top - nav.clientHeight / 2 + el.offsetHeight / 2)
        }
    }, [pathname])

    // Preferencia de barra contraída (solo escritorio). Lectura protegida: el almacenamiento puede fallar.
    useEffect(() => {
        try {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            if (localStorage.getItem(RAIL_KEY) === '1') setRail(true)
        } catch { /* sin almacenamiento */ }
    }, [])

    const toggleRail = () => {
        setRail((r) => {
            try { localStorage.setItem(RAIL_KEY, r ? '0' : '1') } catch { /* ignorar */ }
            return !r
        })
    }

    // Heartbeat: actividad para el panel de administración (cada 60 s).
    useEffect(() => {
        const supabase = createClient()
        const ping = () => { supabase.rpc('heartbeat').then(() => { }, () => { }) }
        ping()
        const interval = setInterval(ping, 60_000)
        return () => clearInterval(interval)
    }, [])

    // Modo Food truck (preferencia de este equipo): otra estructura y otros tokens.
    const { on: truck } = useTruckMode()
    useEffect(() => {
        if (!truck) return
        document.documentElement.setAttribute('data-mode', 'truck')
        return () => document.documentElement.removeAttribute('data-mode')
    }, [truck])
    useEffect(() => {
        if (truck && (pathname === '/dashboard' || pathname === '/dashboard/pos')) router.replace('/dashboard/truck')
    }, [truck, pathname, router])

    // El cajón móvil se cierra al navegar.
    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setDrawerOpen(false)
    }, [pathname])

    // iPad horizontal: el menú desplegado se esconde solo tras unos segundos sin usarlo.
    useEffect(() => {
        if (!drawerOpen) return
        const tablet = window.matchMedia && window.matchMedia('(min-width: 769px) and (max-width: 1180px)').matches
        const el = sidebarRef.current
        if (!tablet || !el) return
        let t: ReturnType<typeof setTimeout>
        const arm = () => { clearTimeout(t); t = setTimeout(() => setDrawerOpen(false), AUTO_HIDE_MS) }
        arm()
        const events = ['touchstart', 'pointerdown', 'scroll', 'keydown']
        events.forEach((e) => el.addEventListener(e, arm, { passive: true, capture: true }))
        return () => {
            clearTimeout(t)
            events.forEach((e) => el.removeEventListener(e, arm, { capture: true }))
        }
    }, [drawerOpen])

    // Esc cierra el cajón móvil.
    useEffect(() => {
        if (!drawerOpen) return
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false) }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [drawerOpen])

    const handleLogout = async () => {
        const sync = getSyncState()
        const unsent = sync.pending + sync.failed.length
        const ok = await confirm({
            title: 'Cerrar sesión',
            message: unsent > 0
                ? `Hay ${unsent} ${unsent === 1 ? 'cambio hecho' : 'cambios hechos'} sin internet que aún no se suben. Se quedan guardados en este dispositivo y se subirán cuando vuelvas a entrar con internet. ¿Salir de todos modos?`
                : '¿Quieres salir de GastroOS en este dispositivo?',
            confirmText: 'Cerrar sesión',
            variant: 'danger',
        })
        if (!ok) return
        await clearOfflineCopies()
        await signOutHere(createClient())
        router.push('/login')
    }

    const groups = visibleGroups({ role, kitchenEnabled, overrides: permissionOverrides }, isPlatformAdmin)
    const workspace = WORKSPACE_ROUTES.some((r) => pathname === r)
    const initial = (businessName || 'G').trim().charAt(0).toUpperCase()

    const navLink = (item: NavItem) => {
        const active = isActive(pathname, item.href)
        return (
            <Link
                key={item.href}
                href={item.href}
                className={['app-nav__item', active && 'is-active'].filter(Boolean).join(' ')}
                aria-current={active ? 'page' : undefined}
                title={item.label}
            >
                <span className="app-nav__icon"><Icon name={item.icon} size={20} /></span>
                <span className="app-nav__label">{item.label}</span>
                <span className="app-nav__short" aria-hidden="true">{item.short || item.label}</span>
            </Link>
        )
    }

    if (truck) {
        const station = pathname === '/dashboard/truck'
        return (
            <div className="app-shell is-truck">
                {!station && <TruckBar><TruckNav onLogout={handleLogout} /></TruckBar>}
                <main id="contenido" className={['app-main', station && 'app-main--station', workspace && 'app-main--workspace'].filter(Boolean).join(' ')}>
                    {!station && <OfflineBanner floating={workspace} />}
                    <RequireAccess>{children}</RequireAccess>
                </main>
            </div>
        )
    }

    return (
        <div className={['app-shell', rail && 'is-rail', drawerOpen && 'is-drawer-open'].filter(Boolean).join(' ')}>
            {/* Móvil: barra superior */}
            <header className="app-topbar">
                <button type="button" className="ui-btn ui-btn--plain ui-btn--icon" onClick={() => setDrawerOpen(true)} aria-label="Abrir menú" aria-expanded={drawerOpen}>
                    <Icon name="menu" size={24} />
                </button>
                <span className="app-topbar__title">{businessName}{branchCount > 1 && branchName ? <span className="app-topbar__branch"> · {branchName}</span> : null}</span>
            </header>

            {/* iPad horizontal: lo único visible del menú; al tocarlo se despliega */}
            <button type="button" className="app-rail-btn" onClick={() => setDrawerOpen((o) => !o)} aria-label="Abrir menú" aria-expanded={drawerOpen}>
                <span className="app-sidebar__logo" aria-hidden="true">{initial}</span>
            </button>

            <div className="app-drawer-backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />

            <aside className="app-sidebar" ref={sidebarRef} aria-label="Navegación principal">
                {(() => {
                    const brand = (
                        <>
                            <span className="app-sidebar__logo" aria-hidden="true">{initial}</span>
                            <span className="app-sidebar__brand-text">
                                <span className="app-sidebar__business">{businessName}</span>
                                <span className="app-sidebar__product">GastroOS · {ROLE_LABEL[role]}</span>
                            </span>
                        </>
                    )
                    // Solo el propietario entra a "Mi plan"; para los demás la marca es solo un rótulo.
                    return role === 'OWNER'
                        ? <Link href="/dashboard/settings/plan" className="app-sidebar__brand" title={`${businessName} · Mi cuenta y plan`}>{brand}</Link>
                        : <div className="app-sidebar__brand" title={businessName}>{brand}</div>
                })()}

                <BranchSwitcher />

                <nav className="app-nav" ref={navRef} aria-label="Principal">
                    {groups.map((g) => (
                        <div key={g.id} className="app-nav__group" role="group" aria-label={g.label}>
                            {g.id !== 'general' && <div className="app-nav__heading">{g.label}</div>}
                            {g.items.map(navLink)}
                        </div>
                    ))}
                </nav>

                <div className="app-sidebar__footer">
                    <div className="app-sidebar__actions">
                        <InstallAppButton />
                        <OfflineReadyButton />
                        <FullscreenButton />
                        <button type="button" className="app-nav__item app-sidebar__collapse" onClick={toggleRail} aria-pressed={rail} aria-label={rail ? 'Expandir barra lateral' : 'Contraer barra lateral'} title={rail ? 'Expandir barra lateral' : 'Contraer barra lateral'}>
                            <span className="app-nav__icon"><Icon name="sidebar" size={20} /></span>
                            <span className="app-nav__label">{rail ? 'Expandir' : 'Contraer'}</span>
                        </button>
                        <button type="button" className="app-nav__item" onClick={handleLogout} aria-label="Cerrar sesión" title="Cerrar sesión">
                            <span className="app-nav__icon"><Icon name="logout" size={20} /></span>
                            <span className="app-nav__label">Salir</span>
                            <span className="app-nav__short" aria-hidden="true">Salir</span>
                        </button>
                    </div>
                </div>
            </aside>

            <main id="contenido" className={['app-main', workspace && 'app-main--workspace'].filter(Boolean).join(' ')}>
                <OfflineBanner floating={workspace} />
                <RequireAccess>{children}</RequireAccess>
            </main>
        </div>
    )
}
