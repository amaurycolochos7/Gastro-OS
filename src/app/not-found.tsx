import Link from 'next/link'
import { AccountStatus } from '@/components/layout/AccountStatus'
import { buttonClass } from '@/components/ui/button-class'

export const metadata = { title: 'Página no encontrada — GastroOS' }

export default function NotFound() {
    return (
        <AccountStatus
            icon="search"
            title="No encontramos esta página"
            actions={<Link href="/dashboard" className={buttonClass({ variant: 'primary', size: 'lg', block: true })}>Ir al inicio</Link>}
            note="Revisa la dirección o vuelve al inicio."
        >
            Es posible que el enlace esté mal escrito o que la página ya no exista.
        </AccountStatus>
    )
}
