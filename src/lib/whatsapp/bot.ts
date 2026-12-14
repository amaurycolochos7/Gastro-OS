// Cliente HTTP del bot de WhatsApp (services/whatsapp-bot). Mismo diseño que Forbice:
// el bot es un servicio aparte con whatsapp-web.js; la app solo le habla por HTTP con
// x-api-key. El bot NO conoce la base de datos. Solo se usa en el servidor.
//
// Variables de entorno de la app:
//   WHATSAPP_BOT_URL       p. ej. http://gastroos-whatsapp-bot:3002 (red interna de Dokploy)
//   WHATSAPP_BOT_API_KEY   la misma clave que tiene el bot

export class BotUnreachableError extends Error {
    readonly code = 'bot_unreachable' as const
    constructor(message = 'No pudimos contactar al servicio de WhatsApp') {
        super(message)
        this.name = 'BotUnreachableError'
    }
}

export class BotSendError extends Error {
    constructor(message: string, readonly status: number, readonly botCode?: string) {
        super(message)
        this.name = 'BotSendError'
    }
}

const botUrl = () => (process.env.WHATSAPP_BOT_URL || 'http://127.0.0.1:3002').replace(/\/+$/, '')
const botKey = () => process.env.WHATSAPP_BOT_API_KEY || ''

export const botConfigured = () => Boolean(botKey())

/**
 * Una sesión de WhatsApp por negocio. SOLO letras, números y "_": el bot guarda cada sesión en una
 * carpeta con el nombre "limpio" (sanitizeSessionKey: todo lo demás → "_") y al reiniciarse la
 * restaura con ESE nombre. Con los guiones del UUID, tras cualquier reinicio del bot la app buscaba
 * "gastro_8dfe…-a904-…" y el bot tenía "gastro_8dfe…_a904_…": WhatsApp aparecía desconectado
 * y los avisos se quedaban esperando aunque la sesión estuviera viva.
 */
export const sessionKeyFor = (businessId: string) => `gastro_${businessId}`.replace(/[^a-zA-Z0-9]/g, '_')

async function botFetch<T>(path: string, init?: RequestInit, timeoutMs = 30_000): Promise<T> {
    if (!botConfigured()) throw new BotUnreachableError('Falta WHATSAPP_BOT_API_KEY en el servidor')
    let res: Response
    try {
        res = await fetch(`${botUrl()}${path}`, {
            ...init,
            headers: { 'Content-Type': 'application/json', 'x-api-key': botKey(), ...init?.headers },
            cache: 'no-store',
            signal: AbortSignal.timeout(timeoutMs),
        })
    } catch (err) {
        throw new BotUnreachableError(`No pudimos contactar al servicio de WhatsApp (${(err as Error).message})`)
    }
    // 502/503/504: el bot está arrancando o la sesión no está lista. No es culpa del destinatario.
    if (res.status === 502 || res.status === 503 || res.status === 504) {
        throw new BotUnreachableError(`Servicio de WhatsApp no disponible (${res.status})`)
    }
    if (!res.ok) {
        let message = `Bot ${path} → ${res.status}`
        let botCode: string | undefined
        try {
            const body = (await res.json()) as { error?: string; code?: string }
            if (body.error) message = body.error
            botCode = body.code
        } catch {
            /* cuerpo vacío */
        }
        throw new BotSendError(message, res.status, botCode)
    }
    return res.json() as Promise<T>
}

export type BotSessionStatus = {
    exists: boolean
    isConnected: boolean
    initializing: boolean
    phoneNumber?: string | null
    pushname?: string | null
    hasQr?: boolean
    /** Vincular con código: 'ready' ya hay código, 'waiting' se está preparando, null no se pidió. */
    pairing?: 'ready' | 'waiting' | null
    /** Por qué WhatsApp no dio el código (BAD_PHONE, TOO_MANY, NOT_READY, PAIR_FAILED). */
    pairError?: string | null
    lastReadyAt?: string | null
    lastError?: string | null
}

const enc = encodeURIComponent

export const botStatus = (sessionKey: string) =>
    botFetch<BotSessionStatus>(`/sessions/${enc(sessionKey)}/status`, undefined, 8_000)

export const botQr = (sessionKey: string) =>
    botFetch<{ qr: string | null; isConnected: boolean; code?: string | null; codePhone?: string | null }>(
        `/sessions/${enc(sessionKey)}/qr`, undefined, 8_000)

/**
 * Vincular con código (no se usa QR). `phone` con lada (52 + 10 dígitos). Si WhatsApp Web ya está abierto
 * devuelve el código al momento; si no, lo arranca y responde { starting: true }: el código llega después
 * por el estado (botQr → code).
 */
export const botPair = (sessionKey: string, phone: string) =>
    botFetch<{ code?: string; starting?: boolean }>(
        `/sessions/${enc(sessionKey)}/pair`, { method: 'POST', body: JSON.stringify({ phone }) }, 40_000)

/** ¿Ese número (52 + 10 dígitos) tiene WhatsApp? Misma consulta que el bot hace antes de enviar. No envía nada. */
export const botCheckNumber = (sessionKey: string, phone: string) =>
    botFetch<{ registered: boolean }>(`/sessions/${enc(sessionKey)}/check-number?phone=${enc(phone)}`, undefined, 15_000)

export const botLogout = (sessionKey: string) =>
    botFetch<{ success: boolean }>(`/sessions/${enc(sessionKey)}/logout`, { method: 'POST' }, 30_000)

export async function botHealth(): Promise<boolean> {
    try {
        const r = await fetch(`${botUrl()}/health`, { cache: 'no-store', signal: AbortSignal.timeout(3_000) })
        return r.ok
    } catch {
        return false
    }
}

export const botSendMessage = (sessionKey: string, phone: string, message: string, timeoutMs = 60_000) =>
    botFetch<{ success: boolean; messageId?: string | null }>(
        '/messages/send', { method: 'POST', body: JSON.stringify({ sessionKey, phone, message }) }, timeoutMs)

/** Manda una imagen (PNG en base64) con un texto debajo. Misma sesión y mismas reglas que el texto. */
export const botSendImage = (sessionKey: string, phone: string, caption: string, base64: string, filename = 'ticket.png') =>
    botFetch<{ success: boolean; messageId?: string | null }>(
        '/messages/send-image',
        { method: 'POST', body: JSON.stringify({ sessionKey, phone, message: caption, base64, mimetype: 'image/png', filename }) },
        90_000)

/** Texto para la persona según el motivo que da el bot. */
export function pairErrorText(code: string | null | undefined): string {
    if (code === 'TOO_MANY') return 'Pediste varios códigos seguidos. Espera unos minutos y vuelve a intentarlo.'
    if (code === 'BAD_PHONE') return 'Revisa el número: escribe los 10 dígitos.'
    if (code === 'ALREADY_CONNECTED') return 'Este WhatsApp ya está conectado.'
    if (code === 'SESSION_LIMIT') return 'El servidor ya tiene el máximo de WhatsApp conectados. Escríbenos para ayudarte.'
    if (code === 'NOT_READY') return 'WhatsApp todavía se está abriendo. Vuelve a pedir el código en un momento.'
    return 'WhatsApp no dio el código esta vez. Vuelve a pedirlo.'
}

export function explainPairError(e: unknown): string {
    if (e instanceof BotUnreachableError) return 'El servicio de WhatsApp no está disponible ahora. Inténtalo en un momento.'
    return pairErrorText(e instanceof BotSendError ? e.botCode : undefined)
}

/** «Escribiendo…» en el chat del cliente (bot conversacional). Mejor esfuerzo: si falla, no pasa nada. */
export const botSendTyping = (sessionKey: string, phone: string) =>
    botFetch<{ success: boolean }>('/messages/typing', { method: 'POST', body: JSON.stringify({ sessionKey, phone }) }, 10_000)

/**
 * Le dice al bot de qué sesiones reenviar los mensajes que llegan (las que tienen el bot conversacional activo)
 * y a qué dirección interna del panel. Es la lista COMPLETA: lo que no esté, deja de reenviarse.
 */
export const botSetChatbotFlags = (sessionKeys: string[], inboundUrl: string) =>
    botFetch<{ ok: boolean; sessions: number }>('/chatbot/flags', { method: 'PUT', body: JSON.stringify({ sessionKeys, inboundUrl }) }, 10_000)
