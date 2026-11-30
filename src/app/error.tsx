'use client'

import { useEffect } from 'react'
import { AccountStatus } from '@/components/layout/AccountStatus'
import { Button, buttonClass } from '@/components/ui/Button'

/** Error inesperado fuera del panel. Nunca muestra detalles técnicos al usuario. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error('[GastroOS] Error de página:', error)
    }, [error])

    return (
        <AccountStatus
            icon="alertCircle"
            tone="danger"
            title="Algo salió mal"
            actions={
                <>
                    <Button variant="primary" size="lg" block onClick={reset} leadingIcon="refresh">Intentar de nuevo</Button>
                    <a href="/dashboard" className={buttonClass({ variant: 'secondary', size: 'lg', block: true })}>Ir al inicio</a>
                </>
            }
            note={error.digest ? `Referencia: ${error.digest}` : undefined}
        >
            No pudimos mostrar esta pantalla. Tus datos están a salvo; inténtalo de nuevo.
        </AccountStatus>
    )
}
