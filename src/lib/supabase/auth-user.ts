import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Usuario autenticado SIN ir al servidor de Auth en cada petición.
 *
 * `auth.getUser()` hace un viaje de red a GoTrue en cada llamada (middleware +
 * layout = 2 por cada página). Nuestro GoTrue firma con ES256, así que el JWT
 * se puede verificar localmente con la llave pública (JWKS).
 *
 * El JWKS se cachea a nivel de módulo (la caché interna de supabase-js vive en
 * cada cliente, y en el servidor se crea un cliente por petición, así que sola
 * no sirve). Si algo falla (sin JWKS, firma inválida, red), se usa
 * `getUser()` como antes: nunca deja entrar a alguien que no debería.
 */

type ClaimsOptions = NonNullable<Parameters<SupabaseClient['auth']['getClaims']>[1]>
type Jwks = NonNullable<ClaimsOptions['jwks']>

const JWKS_TTL_MS = 10 * 60 * 1000
let jwksCache: { jwks: Jwks; at: number } | null = null
let jwksInflight: Promise<Jwks | null> | null = null

async function loadJwks(): Promise<Jwks | null> {
    if (jwksCache && Date.now() - jwksCache.at < JWKS_TTL_MS) return jwksCache.jwks
    if (jwksInflight) return jwksInflight
    jwksInflight = (async () => {
        try {
            const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/.well-known/jwks.json`, {
                headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
                cache: 'no-store',
            })
            if (!res.ok) return jwksCache?.jwks ?? null
            const body = (await res.json()) as Jwks
            if (!body?.keys?.length) return null
            jwksCache = { jwks: body, at: Date.now() }
            return body
        } catch {
            return jwksCache?.jwks ?? null
        } finally {
            jwksInflight = null
        }
    })()
    return jwksInflight
}

export interface AuthUser {
    id: string
    email?: string
}

export async function getAuthUser(supabase: SupabaseClient): Promise<AuthUser | null> {
    const jwks = await loadJwks()
    if (jwks) {
        try {
            const { data, error } = await supabase.auth.getClaims(undefined, { jwks })
            if (data?.claims?.sub) {
                return { id: data.claims.sub, email: data.claims.email as string | undefined }
            }
            if (!error) return null // no hay sesión
        } catch {
            // continúa con getUser()
        }
    }
    const { data: { user } } = await supabase.auth.getUser()
    return user ? { id: user.id, email: user.email } : null
}
