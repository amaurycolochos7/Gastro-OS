import { NextResponse, type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'

// <negocio>.gastroos.cloud → menú en línea del negocio (la raíz se reescribe a /m/<negocio>).
const MENU_HOST = /^([a-z0-9][a-z0-9-]{1,38}[a-z0-9])\.gastroos\.cloud$/
const RESERVED_SUBDOMAINS = new Set(['www', 'api', 'app', 'admin', 'mail', 'studio'])

export async function middleware(request: NextRequest) {
    const host = (request.headers.get('host') || '').split(':')[0].toLowerCase()
    const sub = MENU_HOST.exec(host)?.[1]
    if (sub && !RESERVED_SUBDOMAINS.has(sub) && request.nextUrl.pathname === '/') {
        const url = request.nextUrl.clone()
        url.pathname = `/m/${sub}`
        return NextResponse.rewrite(url)
    }
    return await updateSession(request)
}

export const config = {
    matcher: [
        // /descargas: el programa de impresión se baja en la PC de la impresora, quizá sin sesión.
        // manifest.webmanifest y sw.js: el navegador los pide sin sesión para instalar la app y trabajar sin internet.
        '/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|descargas/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
}
