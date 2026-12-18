import type { IconName } from '@/components/ui/Icon'
import { hasPermission, type Permission } from './permissions'
import type { Role } from './types'

/**
 * Modelo único de navegación del dashboard (menú lateral, riel, cajón móvil y
 * accesos rápidos del Inicio). La navegación NO autoriza: solo oculta lo que el
 * rol no puede usar; cada página y la base (RLS) siguen validando.
 */
export type NavRule =
    | { kind: 'all' }
    | { kind: 'permission'; permission: Permission }
    | { kind: 'roles'; roles: Role[] }

export type NavItem = {
    href: string
    label: string
    /** Texto corto para el riel de tablet. */
    short?: string
    icon: IconName
    rule: NavRule
    kitchenOnly?: boolean
    /** Si se indica, el enlace solo aparece en el menú para estos roles (la página usa `rule`). */
    navRoles?: Role[]
}

export type NavGroup = { id: string; label: string; items: NavItem[] }

export const NAV_GROUPS: NavGroup[] = [
    {
        id: 'general', label: 'General', items: [
            { href: '/dashboard', label: 'Inicio', icon: 'home', rule: { kind: 'all' }, navRoles: ['OWNER', 'ADMIN'] },
        ],
    },
    {
        id: 'operacion', label: 'Operación', items: [
            { href: '/dashboard/pos', label: 'Vender', icon: 'pos', rule: { kind: 'permission', permission: 'order:create' } },
            { href: '/dashboard/pos?view=orders', label: 'Pedidos', icon: 'bag', rule: { kind: 'permission', permission: 'order:create' } },
            { href: '/dashboard/cash', label: 'Caja', icon: 'banknote', rule: { kind: 'permission', permission: 'cash_register:open' } },
            { href: '/dashboard/orders', label: 'Historial', icon: 'receipt', rule: { kind: 'permission', permission: 'order:create' } },
            { href: '/dashboard/kitchen', label: 'Cocina', icon: 'flame', rule: { kind: 'permission', permission: 'order:change_status' }, kitchenOnly: true },
        ],
    },
    {
        id: 'catalogo', label: 'Catálogo', items: [
            { href: '/dashboard/menu', label: 'Menú', icon: 'book', rule: { kind: 'permission', permission: 'product:create' } },
            { href: '/dashboard/menu/recipes', label: 'Recetas', icon: 'flask', rule: { kind: 'permission', permission: 'recipe:edit' } },
            { href: '/dashboard/inventory', label: 'Inventario', icon: 'box', rule: { kind: 'permission', permission: 'inventory:adjust' } },
            { href: '/dashboard/customers', label: 'Clientes', icon: 'user', rule: { kind: 'roles', roles: ['OWNER', 'ADMIN'] } },
        ],
    },
    {
        id: 'analisis', label: 'Análisis', items: [
            { href: '/dashboard/reports', label: 'Reportes', icon: 'fileChart', rule: { kind: 'permission', permission: 'report:sales' } },
            // La página ya admitía OWNER y ADMIN; el menú solo la mostraba al OWNER (hallazgo H07).
            { href: '/dashboard/audit', label: 'Auditoría', icon: 'shield', rule: { kind: 'roles', roles: ['OWNER', 'ADMIN'] } },
        ],
    },
    {
        id: 'configuracion', label: 'Configuración', items: [
            { href: '/dashboard/settings/business', label: 'Negocio', icon: 'store', rule: { kind: 'roles', roles: ['OWNER'] } },
            { href: '/dashboard/settings/branches', label: 'Sucursales', icon: 'pin', rule: { kind: 'roles', roles: ['OWNER'] } },
            { href: '/dashboard/settings/team', label: 'Equipo', icon: 'users', rule: { kind: 'roles', roles: ['OWNER'] } },
            // La página ya permitía editar a OWNER y ADMIN; el menú solo al OWNER (hallazgo H08).
            { href: '/dashboard/settings/printing', label: 'Impresión', icon: 'printer', rule: { kind: 'roles', roles: ['OWNER', 'ADMIN'] } },
            { href: '/dashboard/settings/whatsapp', label: 'WhatsApp', icon: 'message', rule: { kind: 'roles', roles: ['OWNER'] } },
            // El plan y la facturación son del propietario: un cajero no los ve ni entrando por la URL.
            { href: '/dashboard/settings/plan', label: 'Mi plan', icon: 'sparkles', rule: { kind: 'roles', roles: ['OWNER'] } },
        ],
    },
]

export const ADMIN_NAV_ITEM: NavItem = { href: '/admin/businesses', label: 'Administración', short: 'Admin', icon: 'building', rule: { kind: 'all' } }

export type NavContext = { role: Role; kitchenEnabled: boolean; overrides?: Record<string, string[]> | null }

export function canSee(item: NavItem, ctx: NavContext): boolean {
    if (item.kitchenOnly && !ctx.kitchenEnabled) return false
    const r = item.rule
    if (r.kind === 'all') return true
    if (r.kind === 'roles') return r.roles.includes(ctx.role)
    return hasPermission(ctx.role, r.permission, ctx.overrides)
}

export function visibleGroups(ctx: NavContext, isPlatformAdmin = false): NavGroup[] {
    const groups = NAV_GROUPS
        .map((g) => ({ ...g, items: g.items.filter((i) => canSee(i, ctx) && (!i.navRoles || i.navRoles.includes(ctx.role))) }))
        .filter((g) => g.items.length > 0)
    if (isPlatformAdmin) groups.push({ id: 'plataforma', label: 'Plataforma', items: [ADMIN_NAV_ITEM] })
    return groups
}

/** Regla de acceso de una ruta del dashboard (para guardas de página coherentes con el menú). */
export function navItemFor(pathname: string): NavItem | undefined {
    for (const g of NAV_GROUPS) for (const i of g.items) if (i.href === pathname) return i
    return undefined
}

/** Pantalla con la que arranca cada quien: la de su trabajo. Dueño y administrador ven el resumen. */
export function homeFor(ctx: NavContext): string | null {
    const target = ctx.role === 'CASHIER' ? '/dashboard/pos' : ctx.role === 'KITCHEN' ? '/dashboard/kitchen' : ctx.role === 'INVENTORY' ? '/dashboard/inventory' : null
    const item = target ? navItemFor(target) : undefined
    return item && canSee(item, ctx) ? target : null
}

export const ROLE_LABEL: Record<Role, string> = {
    OWNER: 'Propietario',
    ADMIN: 'Administrador',
    CASHIER: 'Cajero',
    KITCHEN: 'Cocina',
    INVENTORY: 'Inventario',
}

/** Rutas de trabajo a pantalla completa (sin márgenes del contenedor). */
export const WORKSPACE_ROUTES = ['/dashboard/pos', '/dashboard/kitchen']
