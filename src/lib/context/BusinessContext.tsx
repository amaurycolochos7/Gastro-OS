'use client'

import { createContext, useContext, useState, useEffect, ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Role, Branch } from '@/lib/types'
import { switchBranchAndReload } from '@/lib/branch'

interface BusinessContextType {
    businessId: string | null
    businessName: string | null
    role: Role | null
    userId: string | null
    permissionOverrides: Record<string, string[]> | null
    kitchenEnabled: boolean
    /** El negocio vende «Aquí» (en local). Apagado: solo Llevar y Domicilio. */
    dineInEnabled: boolean
    /** Cuántas sucursales activas tiene el negocio (aunque el usuario solo vea una). */
    branchCount: number
    /** Sucursales a las que tiene acceso el usuario (una sola si está limitado a una). */
    branches: Branch[]
    /** Sucursal en la que trabaja ahora: las ventas, la caja y la cocina son de esta sucursal. */
    branchId: string | null
    branchName: string | null
    /** Acceso a varias sucursales: puede cambiar de una a otra. */
    canSwitchBranch: boolean
    switchBranch: (branchId: string) => void
    loading: boolean
}

const BusinessContext = createContext<BusinessContextType>({
    businessId: null,
    businessName: null,
    role: null,
    userId: null,
    permissionOverrides: null,
    kitchenEnabled: true,
    dineInEnabled: true,
    branchCount: 0,
    branches: [],
    branchId: null,
    branchName: null,
    canSwitchBranch: false,
    switchBranch: () => { },
    loading: true,
})

export function useBusiness() {
    return useContext(BusinessContext)
}

export interface BusinessInitial {
    businessId: string
    businessName: string | null
    role: Role
    userId: string
    permissionOverrides?: Record<string, string[]> | null
    kitchenEnabled?: boolean
    dineInEnabled?: boolean
    branchCount?: number
    branches?: Branch[]
    branchId?: string | null
    /** El usuario puede cambiar de sucursal (no está limitado a una). */
    canSwitchBranch?: boolean
}

/**
 * `initial` viene del layout del dashboard (servidor), que ya consultó la
 * membresía: así las páginas arrancan a cargar sus datos de inmediato, sin
 * esperar 2 viajes extra (getUser + membership) desde el navegador.
 * Sin `initial` se mantiene el comportamiento anterior (consulta en cliente).
 */
export function BusinessProvider({ children, initial }: { children: ReactNode; initial?: BusinessInitial }) {
    const [state, setState] = useState<BusinessContextType>(() => {
        if (!initial) {
            return { businessId: null, businessName: null, role: null, userId: null, permissionOverrides: null, kitchenEnabled: true, dineInEnabled: true, branchCount: 0, branches: [], branchId: null, branchName: null, canSwitchBranch: false, switchBranch: switchBranchAndReload, loading: true }
        }
        const branches = initial.branches ?? []
        const branchId = initial.branchId ?? null
        return {
            businessId: initial.businessId, businessName: initial.businessName, role: initial.role, userId: initial.userId,
            permissionOverrides: initial.permissionOverrides ?? null, kitchenEnabled: initial.kitchenEnabled ?? true,
            dineInEnabled: initial.dineInEnabled ?? true, branchCount: initial.branchCount ?? branches.length,
            branches, branchId, branchName: branches.find((b) => b.id === branchId)?.name ?? null,
            canSwitchBranch: !!initial.canSwitchBranch && branches.filter((b) => b.active).length > 1,
            switchBranch: switchBranchAndReload, loading: false,
        }
    })

    useEffect(() => {
        if (initial) return
        const loadBusinessData = async () => {
            const supabase = createClient()

            const { data: { user } } = await supabase.auth.getUser()
            if (!user) {
                setState(prev => ({ ...prev, loading: false }))
                return
            }

            const { data: membership } = await supabase
                .from('business_memberships')
                .select('business_id, role, businesses(name)')
                .eq('user_id', user.id)
                .single()

            if (membership) {
                const business = membership.businesses as unknown as { name: string }
                setState({
                    businessId: membership.business_id,
                    businessName: business?.name || null,
                    role: membership.role as Role,
                    userId: user.id,
                    permissionOverrides: null,
                    kitchenEnabled: true,
                    dineInEnabled: true,
                    branchCount: 0,
                    branches: [],
                    branchId: null,
                    branchName: null,
                    canSwitchBranch: false,
                    switchBranch: switchBranchAndReload,
                    loading: false,
                })
            } else {
                setState(prev => ({ ...prev, loading: false }))
            }
        }

        loadBusinessData()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    return (
        <BusinessContext.Provider value={state}>
            {children}
        </BusinessContext.Provider>
    )
}
