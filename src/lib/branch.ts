import type { Branch } from './types'

/** Cookie con la sucursal en la que trabaja un usuario que tiene acceso a varias (la lee el servidor). */
export const BRANCH_COOKIE = 'gos_branch'

export const BRANCH_COLUMNS = 'id, name, position, is_default, active, print_enabled, whatsapp_orders'

/**
 * Sucursal activa: la única del usuario si está limitado a una; si no, la que eligió (cookie) mientras
 * siga existiendo y activa; si no, la principal (o la primera activa).
 */
export function resolveBranchId(branches: Branch[], restrictedId: string | null, cookieValue: string | null | undefined): string | null {
    if (restrictedId) return branches.some((b) => b.id === restrictedId) ? restrictedId : (branches[0]?.id ?? null)
    const usable = branches.filter((b) => b.active)
    const pick = (cookieValue && usable.find((b) => b.id === cookieValue))
        || usable.find((b) => b.is_default)
        || usable[0]
        || branches[0]
    return pick ? pick.id : null
}

/** Guarda la sucursal elegida y recarga: todas las pantallas arrancan limpias en la nueva sucursal. */
export function switchBranchAndReload(branchId: string): void {
    document.cookie = `${BRANCH_COOKIE}=${branchId}; path=/; max-age=31536000; samesite=lax`
    window.location.reload()
}
