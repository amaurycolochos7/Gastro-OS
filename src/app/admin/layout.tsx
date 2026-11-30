import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { AdminLogoutButton } from './AdminLogoutButton'
import { Icon } from '@/components/ui/Icon'
import { ToastProvider } from '@/components/ui/Toast'
import './admin.css'

export const dynamic = 'force-dynamic'

export default async function AdminLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
        redirect('/login')
    }

    // Verificar que es admin
    const { data: isAdmin } = await supabase.rpc('is_admin')
    if (!isAdmin) {
        redirect('/dashboard')
    }

    return (
        <ToastProvider>
            <div className="admin-shell">
                <header className="admin-header">
                    <div className="admin-header__brand">
                        <div className="admin-header__logo" aria-hidden="true">G</div>
                        <span className="admin-header__title">GastroOS Admin</span>
                        <nav className="admin-header__nav" aria-label="Administración">
                            <Link href="/admin/businesses" className="admin-header__link admin-header__link--active" aria-current="page">
                                <Icon name="building" size={16} />
                                <span>Negocios</span>
                            </Link>
                        </nav>
                    </div>
                    <div className="admin-header__actions">
                        <Link href="/dashboard" className="admin-header__link" aria-label="Volver al panel del negocio">
                            <Icon name="chevronLeft" size={16} />
                            <span className="admin-header__label">Panel</span>
                        </Link>
                        <AdminLogoutButton />
                    </div>
                </header>
                <main className="admin-main">
                    {children}
                </main>
            </div>
        </ToastProvider>
    )
}
