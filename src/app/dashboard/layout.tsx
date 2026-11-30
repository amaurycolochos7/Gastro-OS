import { createClient } from '@/lib/supabase/server'
import { getAuthUser } from '@/lib/supabase/auth-user'
import { redirect } from 'next/navigation'
import { Sidebar } from './components/Sidebar'
import { Role } from '@/lib/types'
import { BusinessProvider } from '@/lib/context/BusinessContext'
import { DialogProvider } from '@/lib/context/DialogContext'
import { SubscriptionGuard } from './components/SubscriptionGuard'
import UpdateFlyer from './components/UpdateFlyer'

const TERMS_VERSION = 'v2026-02-12'

export const dynamic = 'force-dynamic'

interface MembershipWithBusiness {
    business_id: string
    role: Role
    businesses: {
        name: string
        deleted_at: string | null
        kitchen_enabled: boolean
    }
}

export default async function DashboardLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const supabase = await createClient()

    // JWT verificado localmente (sin viaje a GoTrue); ver lib/supabase/auth-user.ts
    const user = await getAuthUser(supabase)

    if (!user) {
        redirect('/login')
    }

    // Términos y membresía en paralelo (antes iban una tras otra).
    const [{ data: profile }, { data: membership }] = await Promise.all([
        // maybeSingle evita PGRST116 si no existe
        supabase
            .from('profiles')
            .select('accepted_terms_at, accepted_terms_version')
            .eq('user_id', user.id)
            .maybeSingle(),
        // limit(1) por si tiene múltiples membresías
        supabase
            .from('business_memberships')
            .select('role, business_id, businesses(name, deleted_at, kitchen_enabled)')
            .eq('user_id', user.id)
            .eq('status', 'active')
            .order('created_at', { ascending: true })
            .limit(1)
            .single(),
    ])

    if (!profile?.accepted_terms_at || profile.accepted_terms_version !== TERMS_VERSION) {
        redirect('/terms/accept')
    }

    if (!membership) {
        // Si es admin de plataforma, redirigir al panel admin en vez de onboarding
        const { data: isAdmin } = await supabase.rpc('is_admin')
        if (isAdmin) {
            redirect('/admin')
        }
        redirect('/onboarding')
    }

    // Verificar si el negocio fue eliminado (soft-delete)
    const typedMembership = membership as unknown as MembershipWithBusiness
    if (typedMembership.businesses?.deleted_at) {
        redirect('/account/blocked')
    }

    // Verificar subscription activa (trial válido o plan activo)
    const { data: subStatus } = await supabase.rpc('get_subscription_status', {
        p_business_id: typedMembership.business_id,
    })

    if (!subStatus?.is_active) {
        if (subStatus?.status === 'suspended') {
            redirect('/account/suspended')
        }
        redirect('/billing/upgrade')
    }

    return (
        <BusinessProvider
            initial={{
                businessId: typedMembership.business_id,
                businessName: typedMembership.businesses?.name ?? null,
                role: typedMembership.role,
                userId: user.id,
            }}
        >
            <DialogProvider>
                <SubscriptionGuard businessId={typedMembership.business_id} />
                <div>
                    <Sidebar
                        businessName={typedMembership.businesses.name}
                        role={typedMembership.role}
                        kitchenEnabled={typedMembership.businesses.kitchen_enabled}
                    />
                    <main className="main-content">
                        {children}
                    </main>
                </div>
                <UpdateFlyer />
            </DialogProvider>
        </BusinessProvider>
    )
}
