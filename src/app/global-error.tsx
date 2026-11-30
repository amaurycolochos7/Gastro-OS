'use client'

/**
 * Último recurso si falla el layout raíz: no hay estilos globales cargados,
 * por eso usa estilos mínimos en línea (sin detalles técnicos).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    return (
        <html lang="es">
            <body style={{ margin: 0, minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f5f5f7', color: '#1d1d1f', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', padding: 16 }}>
                <main style={{ maxWidth: 420, width: '100%', background: '#ffffff', borderRadius: 20, padding: '32px 24px', textAlign: 'center', boxShadow: '0 0 0 1px rgba(0,0,0,0.06)' }}>
                    <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>Algo salió mal</h1>
                    <p style={{ fontSize: 15, lineHeight: 1.5, color: '#636366', margin: '0 0 24px' }}>
                        GastroOS no pudo cargar. Tus datos están a salvo.
                    </p>
                    <button
                        type="button"
                        onClick={reset}
                        style={{ width: '100%', minHeight: 48, border: 0, borderRadius: 12, background: '#4f46e5', color: '#ffffff', fontSize: 17, fontWeight: 600, cursor: 'pointer' }}
                    >
                        Intentar de nuevo
                    </button>
                    {error.digest && <p style={{ fontSize: 12, color: '#636366', marginTop: 16 }}>Referencia: {error.digest}</p>}
                </main>
            </body>
        </html>
    )
}
