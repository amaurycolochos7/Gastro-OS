import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Cliente con service role: SOLO en el servidor (rutas de API y worker de WhatsApp).
// Se salta RLS, así que cada uso tiene que filtrar por business_id a mano.
let cached: SupabaseClient | null = null

export function adminConfigured(): boolean {
    return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY)
}

export function createAdminClient(): SupabaseClient {
    if (cached) return cached
    cached = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
        { auth: { autoRefreshToken: false, persistSession: false } }
    )
    return cached
}
