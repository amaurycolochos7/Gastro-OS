import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getAuthUser } from './auth-user'
import { dedupAuthFetch } from './dedup-fetch'

/**
 * Diagnóstico de «me pide iniciar sesión otra vez»: deja una línea en el registro del servidor con si el
 * navegador mandó cookies de sesión y de qué tipo de dispositivo viene (nada de tokens ni datos personales).
 * Con tope por minuto para no llenar el registro.
 */
let logWindow = 0
let logCount = 0
function logNoSession(request: NextRequest) {
    const now = Date.now()
    if (now - logWindow > 60_000) { logWindow = now; logCount = 0 }
    if (++logCount > 20) return
    // Solo páginas (no precargas de Next ni /api): lo que de verdad ve el usuario.
    if (request.headers.get('rsc') === '1' || request.nextUrl.searchParams.has('_rsc')) return
    const names = request.cookies.getAll().map(c => c.name).filter(n => n.indexOf('auth-token') >= 0)
    const ua = (request.headers.get('user-agent') || '').replace(/[^\x20-\x7E]/g, '')
    const device = /iPad|iPhone/.test(ua) ? 'iOS' + (/OS (\d+)_/.exec(ua)?.[1] ?? '?') : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'otro'
    console.warn(`[session] sin-sesion path=${request.nextUrl.pathname} cookies=${names.length ? names.join(',') : 'ninguna'} device=${device}`)
}

export async function updateSession(request: NextRequest) {
    let supabaseResponse = NextResponse.next({
        request,
    })

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            // Una sola renovación de sesión por refresh token (ver dedup-fetch.ts).
            global: { fetch: dedupAuthFetch },
            cookies: {
                getAll() {
                    return request.cookies.getAll()
                },
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
                    supabaseResponse = NextResponse.next({
                        request,
                    })
                    cookiesToSet.forEach(({ name, value, options }) =>
                        supabaseResponse.cookies.set(name, value, options)
                    )
                },
            },
        }
    )

    // Verificación local del JWT (JWKS cacheado) en vez de un viaje a GoTrue
    // en cada petición; también refresca la sesión si expiró.
    const user = await getAuthUser(supabase)

    // Rutas públicas
    const publicPaths = ['/login', '/register', '/forgot-password', '/auth/callback', '/api']
    // /terms es pública por coincidencia EXACTA (se enlaza desde el registro);
    // /terms/accept sigue protegida porque guarda la aceptación del usuario.
    const isPublicPath = publicPaths.some(path => request.nextUrl.pathname.startsWith(path))
        || request.nextUrl.pathname.startsWith('/m/') // menú en línea de cada negocio
        || request.nextUrl.pathname === '/terms'

    if (!user && !isPublicPath && request.nextUrl.pathname !== '/') {
        logNoSession(request)
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        return NextResponse.redirect(url)
    }

    return supabaseResponse
}
