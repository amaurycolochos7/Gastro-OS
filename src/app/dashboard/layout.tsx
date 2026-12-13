import { createClient } from '@/lib/supabase/server'
import { getAuthUser } from '@/lib/supabase/auth-user'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { AppShell } from '@/components/layout/AppShell'
import { ToastProvider } from '@/components/ui/Toast'
import { Role, Branch } from '@/lib/types'
import { BRANCH_COOKIE, BRANCH_COLUMNS, resolveBranchId } from '@/lib/branch'
import { BusinessProvider } from '@/lib/context/BusinessContext'
import { DialogProvider } from '@/lib/context/DialogContext'
import { SubscriptionGuard } from './components/SubscriptionGuard'
import { OfflineSupport } from './components/OfflineSupport'

const TERMS_VERSION = 'v2026-02-12'

export const dynamic = 'force-dynamic'

interface MembershipWithBusiness {
    business_id: string
    role: Role
    /** null = trabaja en todas las sucursales (dueño / administrador general). */
    branch_id: string | null
    businesses: {
        name: string
        deleted_at: string | null
        kitchen_enabled: boolean
        permission_overrides: Record<string, string[]> | null
    } | null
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
            .select('role, business_id, branch_id, businesses(name, deleted_at, kitchen_enabled, permission_overrides)')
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

    // Verificar si el negocio fue eliminado (soft-delete). Con el negocio eliminado,
    // RLS ya no devuelve la fila de `businesses` (llega null): antes eso provocaba
    // un error 500 al leer su nombre; ahora también se considera eliminado.
    const typedMembership = membership as unknown as MembershipWithBusiness
    const business = typedMembership.businesses
    if (!business || business.deleted_at) {
        redirect('/account/blocked')
    }

    // Suscripción activa y (para mostrar el acceso al panel) si es admin de plataforma, en paralelo.
    const [{ data: subStatus }, { data: isPlatformAdmin }, { data: branchRows }, cookieStore] = await Promise.all([
        supabase.rpc('get_subscription_status', { p_business_id: typedMembership.business_id }),
        supabase.rpc('is_admin'),
        // RLS entrega solo las sucursales a las que el usuario tiene acceso.
        supabase.from('branches').select(BRANCH_COLUMNS).eq('business_id', typedMembership.business_id).order('position'),
        cookies(),
    ])
    const branches = (branchRows ?? []) as Branch[]
    const branchId = resolveBranchId(branches, typedMembership.branch_id, cookieStore.get(BRANCH_COOKIE)?.value)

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
                businessName: business.name ?? null,
                role: typedMembership.role,
                userId: user.id,
                permissionOverrides: business.permission_overrides ?? null,
                kitchenEnabled: business.kitchen_enabled,
                branches,
                branchId,
                canSwitchBranch: !typedMembership.branch_id,
            }}
        >
            <ToastProvider>
                <DialogProvider>
                    <SubscriptionGuard businessId={typedMembership.business_id} />
                    <AppShell
                        businessName={business.name}
                        role={typedMembership.role}
                        kitchenEnabled={business.kitchen_enabled}
                        permissionOverrides={business.permission_overrides ?? null}
                        isPlatformAdmin={!!isPlatformAdmin}
                    >
                        {children}
                    </AppShell>
                    <OfflineSupport />
                </DialogProvider>
            </ToastProvider>
        </BusinessProvider>
    )
}
