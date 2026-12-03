// Verifica que un mensaje entrante venga DEL BOT (y no de cualquiera que conozca la dirección).
// Mismo algoritmo que services/whatsapp-bot/src/chatbot.js:
//   K = HMAC-SHA256(WHATSAPP_BOT_API_KEY, "gastro-chatbot-inbound-v1");  sig = HMAC-SHA256(K, ts + "." + id + "." + cuerpo)
// La firma cubre el cuerpo, la hora y un id único: no se puede alterar un mensaje ni repetir una firma vieja.
import { createHmac, timingSafeEqual } from 'crypto'

const MAX_SKEW_MS = 2 * 60_000
const seen = new Map<string, number>()

export function signChatbot(sharedKey: string, rawBody: string, ts: string, id: string): string {
    const k = createHmac('sha256', sharedKey).update('gastro-chatbot-inbound-v1').digest()
    return createHmac('sha256', k).update(`${ts}.${id}.${rawBody}`).digest('hex')
}

export function verifyChatbotRequest(headers: Headers, rawBody: string, sharedKey: string | undefined, now = Date.now()): boolean {
    if (!sharedKey) return false
    const ts = headers.get('x-bs-ts') || ''
    const id = headers.get('x-bs-id') || ''
    const sig = headers.get('x-bs-sig') || ''
    if (!/^\d{10,15}$/.test(ts) || !/^[a-f0-9]{16,64}$/.test(id) || !/^[a-f0-9]{64}$/.test(sig)) return false
    if (Math.abs(now - Number(ts)) > MAX_SKEW_MS) return false
    const want = Buffer.from(signChatbot(sharedKey, rawBody, ts, id), 'hex')
    const got = Buffer.from(sig, 'hex')
    if (want.length !== got.length || !timingSafeEqual(want, got)) return false
    // Una firma buena solo sirve una vez.
    for (const [k, t] of seen) if (now - t > MAX_SKEW_MS * 2) seen.delete(k)
    if (seen.has(id)) return false
    seen.set(id, now)
    return true
}
