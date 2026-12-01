// Prueba de conexión para el modo sin internet (lib/offline/net.ts). Sin datos ni sesión.
export const dynamic = 'force-dynamic'

export function GET() {
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
}
