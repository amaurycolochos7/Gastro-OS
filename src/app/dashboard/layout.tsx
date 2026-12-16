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
import { AccessGuard } from './components/AccessGuard'
import { createAdminClient } from '@/lib/supabase/admin'
import { DISABLED_PATH, isAccessDisabled } from '@/lib/auth/disabled'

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
        dine_in_enabled: boolean | null
        permission_overrides: Record<string, string[]> | null
    } | null
}

/** Sucursales activas del negocio (sin RLS: el usuario limitado a una también cuenta las demás). */
async function countActiveBranches(businessId: string, ownBranchId: string | null): Promise<number> {
    if (!ownBranchId) return 0 // acceso total: ya ve todas, se usa branches.length
    try {
        const { count } = await createAdminClient().from('branches').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('active', true)
        return count ?? 1
    } catch {
        return 1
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
            .select('role, business_id, branch_id, businesses(name, deleted_at, kitchen_enabled, dine_in_enabled, permission_overrides)')
            .eq('user_id', user.id)
            .eq('status', 'active')
            .order('created_at', { ascending: true })
            .limit(1)
            .single(),
    ])

    // Desactivado: ni términos ni onboarding.
    if (!membership && await isAccessDisabled(supabase)) {
        redirect(DISABLED_PATH)
    }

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
    const [{ data: subStatus }, { data: isPlatformAdmin }, { data: branchRows }, cookieStore, branchCount] = await Promise.all([
        supabase.rpc('get_subscription_status', { p_business_id: typedMembership.business_id }),
        supabase.rpc('is_admin'),
        // RLS entrega solo las sucursales a las que el usuario tiene acceso.
        supabase.from('branches').select(BRANCH_COLUMNS).eq('business_id', typedMembership.business_id).order('position'),
        cookies(),
        // Un usuario limitado a una sucursal solo ve esa; el total real decide si se muestra su nombre.
        countActiveBranches(typedMembership.business_id, typedMembership.branch_id),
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
                dineInEnabled: business.dine_in_enabled ?? true,
                branchCount: typedMembership.branch_id ? branchCount : branches.filter((b) => b.active).length,
                branches,
                branchId,
                canSwitchBranch: !typedMembership.branch_id,
            }}
        >
            <ToastProvider>
                <DialogProvider>
                    <SubscriptionGuard businessId={typedMembership.business_id} />
                    <AccessGuard />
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
