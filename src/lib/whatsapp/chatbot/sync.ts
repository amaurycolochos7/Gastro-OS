// Mantiene al bot al día de qué negocios tienen el bot conversacional activo.
// El bot solo reenvía mensajes de las sesiones de esta lista (privacidad: un WhatsApp con el bot apagado nunca sale del bot).
// Se manda al cambiar el interruptor y cada minuto (así sobrevive a reinicios de cualquiera de los dos servicios).
import os from 'os'
import { adminConfigured, createAdminClient } from '@/lib/supabase/admin'
import { botConfigured, botSetChatbotFlags, sessionKeyFor } from '../bot'
import { forgetBotCache } from './service'

/** Dirección interna del panel a la que el bot reenvía. CHATBOT_INBOUND_URL la fija a mano; si no, el nombre de este contenedor. */
export const inboundUrl = () =>
    (process.env.CHATBOT_INBOUND_URL || '').trim() || `http://${os.hostname()}:${process.env.PORT || 3000}/api/whatsapp/inbound`

export async function syncBotFlags(): Promise<{ ok: boolean; sessions: number; error?: string }> {
    if (!botConfigured() || !adminConfigured()) return { ok: false, sessions: 0, error: 'sin configurar' }
    forgetBotCache()
    try {
        const { data, error } = await createAdminClient().from('wa_settings').select('business_id').or('bot_enabled.eq.true,web_menu_enabled.eq.true')
        if (error) return { ok: false, sessions: 0, error: error.message }
        const keys = (data || []).map(r => sessionKeyFor(r.business_id as string))
        const res = await botSetChatbotFlags(keys, inboundUrl())
        return { ok: !!res.ok, sessions: keys.length }
    } catch (e) {
        return { ok: false, sessions: 0, error: (e as Error).message }
    }
}

let started = false
export function startBotSync() {
    if (started) return
    started = true
    const first = setTimeout(() => { void syncBotFlags() }, 8_000)
    first.unref?.()
    const t = setInterval(() => { void syncBotFlags() }, 60_000)
    t.unref?.()
}
