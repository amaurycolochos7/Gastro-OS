'use client'

import { useEffect } from 'react'
import { ErrorState } from '@/components/ui/Feedback'
import { Page } from '@/components/ui/Page'

/** Error dentro del panel: conserva el menú lateral y permite reintentar. */
export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error('[GastroOS] Error en el panel:', error)
    }, [error])

    return (
        <Page>
            <ErrorState
                title="No pudimos cargar esta sección"
                description={`Tus datos están a salvo. Inténtalo de nuevo; si continúa, avísanos.${error.digest ? ` Referencia: ${error.digest}` : ''}`}
                onRetry={reset}
            />
        </Page>
    )
}
