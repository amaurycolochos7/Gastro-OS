import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getAuthUser } from './auth-user'

export async function updateSession(request: NextRequest) {
    let supabaseResponse = NextResponse.next({
        request,
    })

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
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
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        return NextResponse.redirect(url)
    }

    return supabaseResponse
}
