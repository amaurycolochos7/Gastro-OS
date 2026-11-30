'use client'

import { createContext, useContext, useState, useEffect, ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Role } from '@/lib/types'

interface BusinessContextType {
    businessId: string | null
    businessName: string | null
    role: Role | null
    userId: string | null
    permissionOverrides: Record<string, string[]> | null
    kitchenEnabled: boolean
    loading: boolean
}

const BusinessContext = createContext<BusinessContextType>({
    businessId: null,
    businessName: null,
    role: null,
    userId: null,
    permissionOverrides: null,
    kitchenEnabled: true,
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
}

/**
 * `initial` viene del layout del dashboard (servidor), que ya consultó la
 * membresía: así las páginas arrancan a cargar sus datos de inmediato, sin
 * esperar 2 viajes extra (getUser + membership) desde el navegador.
 * Sin `initial` se mantiene el comportamiento anterior (consulta en cliente).
 */
export function BusinessProvider({ children, initial }: { children: ReactNode; initial?: BusinessInitial }) {
    const [state, setState] = useState<BusinessContextType>(() => initial
        ? { ...initial, permissionOverrides: initial.permissionOverrides ?? null, kitchenEnabled: initial.kitchenEnabled ?? true, loading: false }
        : { businessId: null, businessName: null, role: null, userId: null, permissionOverrides: null, kitchenEnabled: true, loading: true })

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
