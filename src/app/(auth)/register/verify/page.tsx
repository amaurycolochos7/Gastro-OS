import Link from 'next/link'
import { AccountStatus } from '@/components/layout/AccountStatus'
import { buttonClass } from '@/components/ui/button-class'

export default function VerifyPage() {
    return (
        <AccountStatus
            icon="mail"
            tone="accent"
            title="Revisa tu correo"
            actions={<Link href="/login" className={buttonClass({ variant: 'secondary', size: 'lg', block: true })}>Ir a iniciar sesión</Link>}
            note="¿No llegó? Revisa la carpeta de spam o promociones."
        >
            Te enviamos un enlace de verificación. Ábrelo desde tu correo para activar tu cuenta.
        </AccountStatus>
    )
}
