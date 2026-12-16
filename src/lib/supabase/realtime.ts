import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'

/**
 * Suscribe un canal cuando la sesión ya está puesta en Realtime. Sin esto el canal a veces se unía como
 * anónimo (carrera al cargar la página): decía "En vivo" pero no llegaba ningún cambio.
 * Devuelve la función que lo cierra.
 */
export function subscribeWithSession(supabase: SupabaseClient, channel: RealtimeChannel, onStatus?: (status: string) => void): () => void {
    let closed = false
    const go = () => { if (!closed) channel.subscribe(onStatus) }
    supabase.realtime.setAuth().then(go, go)
    return () => {
        closed = true
        void supabase.removeChannel(channel)
    }
}
