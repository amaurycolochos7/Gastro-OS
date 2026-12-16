// Copia de seguridad de la sesión en el propio dispositivo.
//
// En el iPad (Safari 12) las cookies de sesión a veces dejan de llegar al servidor (p. ej. después de
// un despliegue) aunque la sesión sigue vigente en el servidor de autenticación, y la app mandaba a
// iniciar sesión otra vez. Aquí se guarda una copia de los tokens en localStorage y, si la sesión
// desaparece, la pantalla de login la restaura sola (sin pedir contraseña).
//
// - Se borra al cerrar sesión de verdad (evento SIGNED_OUT) o si el servidor la rechaza.
// - Solo se intenta recuperar una vez por minuto (evita ciclos login ↔ dashboard).
// Sintaxis compatible con Safari 12: todo el acceso a almacenamiento va en try/catch.

import type { SupabaseClient } from '@supabase/supabase-js'

const KEY = 'gos-session-backup'
const GUARD_KEY = 'gos-session-recover-at'
const SYNC_MS = 60_000
/** Una copia sin usarse más de esto ya no sirve: los tokens no se quedan para siempre en el dispositivo. */
const MAX_AGE_MS = 14 * 86_400_000

type Backup = { access_token: string; refresh_token: string; saved_at: number }

function readBackup(): Backup | null {
    try {
        const raw = localStorage.getItem(KEY)
        if (!raw) return null
        const b = JSON.parse(raw)
        if (b && typeof b.access_token === 'string' && typeof b.refresh_token === 'string') {
            if (Date.now() - Number(b.saved_at || 0) <= MAX_AGE_MS) return b as Backup
            clearSessionBackup()
        }
    } catch { /* sin almacenamiento o dato dañado */ }
    return null
}

function writeBackup(s: { access_token: string; refresh_token: string }) {
    try {
        localStorage.setItem(KEY, JSON.stringify({ access_token: s.access_token, refresh_token: s.refresh_token, saved_at: Date.now() }))
    } catch { /* sin almacenamiento: no pasa nada */ }
}

export function clearSessionBackup() {
    try { localStorage.removeItem(KEY) } catch { /* ignorar */ }
}

/**
 * Cierra la sesión SOLO en este dispositivo. El `signOut()` normal cierra la sesión del usuario en TODOS sus
 * dispositivos (scope «global»): si el cajero salía en el teléfono, la tablet del mostrador se quedaba sin sesión
 * en pleno turno.
 */
export async function signOutHere(supabase: SupabaseClient): Promise<void> {
    clearSessionBackup()
    try {
        await supabase.auth.signOut({ scope: 'local' })
    } catch { /* sin red: las cookies locales se borran igual */ }
    // Otra vez: la copia automática pudo reescribirse mientras se cerraba.
    clearSessionBackup()
}

export function hasSessionBackup(): boolean {
    return readBackup() !== null
}

/** Mantiene al día la copia mientras la app está abierta. Devuelve la función que lo detiene. */
export function startSessionBackup(supabase: SupabaseClient): () => void {
    // SIGNED_OUT NO borra la copia: también se dispara cuando una renovación falla por una carrera pasajera, y
    // justo entonces la copia es lo que permite volver a entrar sin contraseña. Solo «Cerrar sesión» la borra
    // (signOutHere); si el servidor ya no la acepta, recoverSession la descarta sola.
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        if (session?.refresh_token) writeBackup(session)
    })

    const sync = async () => {
        try {
            const { data: { session } } = await supabase.auth.getSession()
            if (session?.refresh_token) writeBackup(session)
        } catch { /* sin red: se intenta en la siguiente */ }
    }
    void sync()
    const timer = setInterval(sync, SYNC_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void sync() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onVisible)

    return () => {
        data.subscription.unsubscribe()
        clearInterval(timer)
        document.removeEventListener('visibilitychange', onVisible)
        window.removeEventListener('pageshow', onVisible)
    }
}

export type RecoverResult = 'none' | 'already' | 'ok' | 'failed'

/**
 * Restaura la sesión desde la copia. Se llama desde la pantalla de login.
 * - Si hay cookie de sesión pero el servidor la rechazó: la renueva.
 * - Si no hay cookie: la reconstruye con los tokens guardados.
 */
export async function recoverSession(supabase: SupabaseClient): Promise<RecoverResult> {
    const backup = readBackup()
    if (!backup) return 'none'
    try {
        const last = Number(sessionStorage.getItem(GUARD_KEY) || 0)
        if (Date.now() - last < 60_000) return 'already'
        sessionStorage.setItem(GUARD_KEY, String(Date.now()))
    } catch { /* sin sessionStorage: se intenta igual */ }

    try {
        const { data: { session } } = await supabase.auth.getSession()
        if (session) {
            const { data, error } = await supabase.auth.refreshSession()
            if (!error && data.session) return 'ok'
        }
        const { data, error } = await supabase.auth.setSession({ access_token: backup.access_token, refresh_token: backup.refresh_token })
        if (!error && data.session) return 'ok'
        // El servidor la rechazó de forma definitiva: la copia ya no sirve.
        const status = (error as { status?: number } | null)?.status
        if (status === 400 || status === 401 || status === 403) clearSessionBackup()
        return 'failed'
    } catch {
        return 'failed'
    }
}

/** Avisa al servidor qué pasó (solo texto corto y el tipo de navegador) para poder diagnosticar. */
export function reportSessionEvent(event: 'recovered' | 'recover_failed') {
    try {
        if (navigator.sendBeacon) navigator.sendBeacon('/api/auth/session-log', JSON.stringify({ event }))
    } catch { /* ignorar */ }
}
