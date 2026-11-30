import type { MetadataRoute } from 'next'

// Permite instalar GastroOS como app (pantalla completa, sin barra del navegador).
export default function manifest(): MetadataRoute.Manifest {
    return {
        name: 'GastroOS - Punto de Venta',
        short_name: 'GastroOS',
        start_url: '/dashboard',
        scope: '/',
        display: 'standalone',
        background_color: '#f8fafc',
        theme_color: '#4f46e5',
        icons: [
            { src: '/icon.png', sizes: '192x192', type: 'image/png' },
            { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
        ],
    }
}
