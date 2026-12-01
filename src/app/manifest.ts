import type { MetadataRoute } from 'next'

// Permite instalar GastroOS como app (pantalla completa, sin barra del navegador). Abre directo
// en el Punto de venta, que funciona sin internet (public/sw.js + lib/offline).
export default function manifest(): MetadataRoute.Manifest {
    return {
        id: '/dashboard/pos',
        name: 'GastroOS - Punto de Venta',
        short_name: 'GastroOS',
        description: 'Punto de venta para restaurantes. Funciona sin internet y sube todo al volver la conexión.',
        lang: 'es-MX',
        start_url: '/dashboard/pos',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#f5f5f7',
        theme_color: '#4f46e5',
        icons: [
            { src: '/icon.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
            { src: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
        ],
    }
}
