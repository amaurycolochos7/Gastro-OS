import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone } from '@/lib/whatsapp/phone'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { DISABLED_MESSAGE, isAccessDisabled } from '@/lib/auth/disabled'

export const dynamic = 'force-dynamic'

const GENERIC = 'Teléfono o contraseña incorrectos.'

/** Freno contra adivinar contraseñas: máximo 8 intentos fallidos cada 10 minutos por teléfono y por IP. */
const WINDOW_MS = 10 * 60_000
const MAX_FAILS = 8

/**
 * Inicio de sesión con teléfono. La cuenta se busca por su teléfono (ver supabase/phone-login.sql) y
 * se entra con el correo de esa cuenta —el real o el interno "<teléfono>@phone.local"—, así que no
 * depende de que el servidor de autenticación tenga activado el acceso por SMS. La sesión queda en
 * las cookies igual que con el correo. Los errores son siempre los mismos para no revelar qué
 * teléfonos existen.
 */
export async function POST(request: Request) {
    const body = await request.json().catch(() => ({})) as { phone?: unknown; password?: unknown }
    const phone = normalizePhone(typeof body.phone === 'string' ? body.phone : '')
    const password = typeof body.password === 'string' ? body.password : ''
    if (!phone) return NextResponse.json({ error: 'Escribe tu teléfono de 10 dígitos.' }, { status: 400 })
    if (!password) return NextResponse.json({ error: 'Escribe tu contraseña.' }, { status: 400 })

    const keys = [`p:${phone}`, `i:${clientIp(request)}`]
    if (await rateLimit(keys, WINDOW_MS, false) >= MAX_FAILS) {
        return NextResponse.json({ error: 'Demasiados intentos. Espera unos minutos e intenta de nuevo.' }, { status: 429 })
    }

    const admin = createAdminClient()
    const { data: userId } = await admin.rpc('user_id_for_phone', { p_phone: phone })
    let email: string | null = null
    if (typeof userId === 'string') {
        const { data } = await admin.auth.admin.getUserById(userId)
        email = data?.user?.email ?? null
    }
    if (!email) {
        await rateLimit(keys, WINDOW_MS, true)
        return NextResponse.json({ error: GENERIC }, { status: 401 })
    }

    const supabase = await createClient()
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
        await rateLimit(keys, WINDOW_MS, true)
        return NextResponse.json({ error: GENERIC }, { status: 401 })
    }
    // Solo llega aquí con la contraseña correcta: decirle que está desactivado no revela nada a terceros.
    if (await isAccessDisabled(supabase)) {
        await supabase.auth.signOut({ scope: 'local' })
        return NextResponse.json({ error: DISABLED_MESSAGE }, { status: 403 })
    }
    return NextResponse.json({ ok: true })
}
