// Mensajes que LLEGAN al WhatsApp de la empresa: el bot los reenvía al panel, que entiende las respuestas «1» y «2» a los
// avisos para autorizar un corte. Solo la sesión de la plataforma lo hace, y solo reenvía lo mínimo:
//   · mensajes de texto de chats individuales (nunca grupos, estados, canales ni lo que escribe la propia cuenta),
//   · cortos (una respuesta de un número o una palabra no pasa de unos cuantos caracteres): una conversación larga de
//     una persona nunca sale del bot.
// El bot no decide nada: el panel valida quién escribe y qué aviso responde.
import http from 'http';
import https from 'https';
import { createHmac, randomBytes } from 'crypto';

export const INBOUND_MAX_CHARS = 40;

const sessionKey = () => process.env.INBOUND_SESSION_KEY || 'forbice_platform';
export const inboundUrl = () => (process.env.INBOUND_URL || '').trim();

/** ¿Este mensaje entrante de esta sesión se reenvía al panel? */
export function shouldForward(msg, key) {
    if (!inboundUrl() || key !== sessionKey()) return false;
    if (!msg || msg.fromMe || msg.isStatus || msg.isGif) return false;
    if (msg.type && msg.type !== 'chat') return false;
    const from = String(msg.from || '');
    if (!/@(c\.us|lid)$/.test(from)) return false; // ni grupos (@g.us), ni estados, ni canales
    const body = typeof msg.body === 'string' ? msg.body.trim() : '';
    return body.length > 0 && body.length <= INBOUND_MAX_CHARS;
}

/** El cuerpo que se manda al panel. */
export function buildPayload(msg, phone, quotedMsgId) {
    return {
        from: phone,
        body: String(msg.body).trim().slice(0, INBOUND_MAX_CHARS),
        quotedMsgId: quotedMsgId || null,
        msgId: msg.id?._serialized || null,
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : null,
    };
}

/**
 * Firma de la llamada (mismo algoritmo que src/lib/inbound-auth.ts del panel):
 *   K = HMAC-SHA256(clave compartida, "forbice-inbound-v1");  sig = HMAC-SHA256(K, ts + "." + id + "." + cuerpo)
 * La firma cubre el cuerpo original, la hora y un identificador único: no se puede alterar el mensaje ni repetir una firma vieja.
 */
export function signInbound(sharedKey, rawBody, ts, id) {
    const k = createHmac('sha256', sharedKey).update('forbice-inbound-v1').digest();
    return createHmac('sha256', k).update(`${ts}.${id}.${rawBody}`).digest('hex');
}

/** POST al panel con la firma (y, durante la transición, la clave). Va al listener INTERNO del panel. */
export function postToPanel(payload, { url = inboundUrl(), apiKey = process.env.WHATSAPP_BOT_API_KEY, host = process.env.INBOUND_HOST } = {}) {
    return new Promise((resolve, reject) => {
        if (!url || !apiKey) return reject(new Error('inbound no configurado'));
        const u = new URL(url);
        const data = JSON.stringify(payload);
        const ts = Date.now();
        const id = randomBytes(16).toString('hex');
        const lib = u.protocol === 'https:' ? https : http;
        const req = lib.request(
            {
                method: 'POST',
                hostname: u.hostname,
                port: u.port || (u.protocol === 'https:' ? 443 : 80),
                path: u.pathname + u.search,
                headers: {
                    'content-type': 'application/json',
                    'content-length': Buffer.byteLength(data),
                    'x-bs-ts': String(ts),
                    'x-bs-id': id,
                    'x-bs-sig': signInbound(apiKey, data, ts, id),
                    // Transición: un panel que aún no verifica la firma sigue aceptando la clave. El panel nuevo prefiere la firma.
                    'x-api-key': apiKey,
                    ...(host ? { host } : {}),
                },
                timeout: 8000,
            },
            (res) => {
                res.resume();
                res.on('end', () => (res.statusCode && res.statusCode < 300 ? resolve(res.statusCode) : reject(new Error(`panel respondió ${res.statusCode}`))));
            },
        );
        req.on('timeout', () => req.destroy(new Error('tiempo agotado')));
        req.on('error', reject);
        req.end(data);
    });
}

/** Reenvía un mensaje entrante si toca. Nunca lanza: un fallo aquí no debe afectar a la sesión. */
export async function forwardInbound(session, msg) {
    try {
        if (!shouldForward(msg, session.sessionKey)) return false;
        const phones = await session._resolvePhones([msg.from]);
        const phone = phones.get(msg.from);
        if (!phone) return false;
        let quoted = null;
        if (msg.hasQuotedMsg) {
            try {
                quoted = (await msg.getQuotedMessage())?.id?._serialized || null;
            } catch {
                quoted = null;
            }
        }
        await postToPanel(buildPayload(msg, phone, quoted));
        return true;
    } catch (e) {
        console.warn(`[inbound] no pude avisar al panel: ${e.message}`);
        return false;
    }
}
