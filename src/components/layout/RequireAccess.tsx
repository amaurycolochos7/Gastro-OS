'use client'

import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { useBusiness } from '@/lib/context/BusinessContext'
import { canSee, navItemFor } from '@/lib/navigation'
import { EmptyState } from '@/components/ui/Feedback'
import { ButtonLink } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/Feedback'

/**
 * Guarda de interfaz: aplica a la página la MISMA regla que el menú
 * (lib/navigation.ts). No sustituye a RLS ni a las RPC: evita que un rol sin
 * permiso vea una pantalla que no puede usar al escribir la URL (hallazgo H09).
 * No amplía permisos: si la ruta no está en el menú, no restringe.
 */
export function RequireAccess({ children, href }: { children: ReactNode; href?: string }) {
    const pathname = usePathname() || ''
    const { role, permissionOverrides, loading } = useBusiness()
    const item = navItemFor(href || pathname)
    if (!item) return <>{children}</>
    if (loading || !role) return <LoadingState />
    // kitchenEnabled no se evalúa aquí: la página de Cocina ya informa si está desactivada.
    const allowed = canSee({ ...item, kitchenOnly: false }, { role, kitchenEnabled: true, overrides: permissionOverrides })
    if (allowed) return <>{children}</>
    return (
        <EmptyState
            icon="lock"
            title="No tienes acceso a esta sección"
            description="Tu rol no incluye este módulo. Si lo necesitas, pide al propietario del negocio que ajuste tus permisos."
            actions={<ButtonLink href="/dashboard" variant="primary">Ir al inicio</ButtonLink>}
        />
    )
}
