// Bot conversacional: reenvía al panel los mensajes que LLEGAN al WhatsApp de un negocio que lo tiene activado.
//
// Privacidad (importante): el WhatsApp del negocio puede ser el mismo del dueño, con chats personales.
// Por eso el bot SOLO reenvía de las sesiones que el panel marcó como "bot activo" (PUT /chatbot/flags, que el panel
// repite cada minuto y al cambiar el interruptor). Sin marca, ningún mensaje sale de este servicio.
//   · solo chats individuales (nunca grupos, estados ni canales ni lo que escribe la propia cuenta),
//   · solo texto (hasta 600 caracteres) y ubicaciones de WhatsApp; nada de fotos, audios ni archivos.
// El bot no decide nada: el panel valida y contesta.
import fs from 'fs';
import path from 'path';
import http from 'http';
import https from 'https';
import { createHmac, randomBytes } from 'crypto';

export const CHATBOT_MAX_CHARS = 600;

const dataDir = () => path.dirname(process.env.WWEBJS_DATA_PATH || path.resolve(process.cwd(), '.wwebjs_auth'));
const flagsFile = () => path.join(dataDir(), 'chatbot-flags.json');

let flags = null; // { sessionKeys: Set<string>, inboundUrl: string }

function load() {
    if (flags) return flags;
    flags = { sessionKeys: new Set(), inboundUrl: '' };
    try {
        const raw = JSON.parse(fs.readFileSync(flagsFile(), 'utf8'));
        flags = { sessionKeys: new Set(Array.isArray(raw.sessionKeys) ? raw.sessionKeys.map(String) : []), inboundUrl: String(raw.inboundUrl || '') };
    } catch {
        /* sin archivo todavía: nada activado */
    }
    return flags;
}

/** Reemplaza TODO el estado (el panel manda la lista completa). Se guarda en el volumen para sobrevivir reinicios. */
export function setChatbotFlags(sessionKeys, inboundUrl) {
    flags = { sessionKeys: new Set(sessionKeys.map(String)), inboundUrl: String(inboundUrl || '') };
    try {
        fs.mkdirSync(dataDir(), { recursive: true });
        fs.writeFileSync(flagsFile(), JSON.stringify({ sessionKeys: [...flags.sessionKeys], inboundUrl: flags.inboundUrl }));
    } catch (e) {
        console.warn(`[chatbot] no pude guardar las marcas: ${e.message}`);
    }
    return { sessions: flags.sessionKeys.size };
}

export const chatbotActive = (sessionKey) => {
    const f = load();
    return !!f.inboundUrl && f.sessionKeys.has(sessionKey);
};

/** ¿Este mensaje se reenvía al panel? */
export function shouldForwardChatbot(msg, sessionKey) {
    if (!chatbotActive(sessionKey)) return false;
    if (!msg || msg.fromMe || msg.isStatus || msg.isGif) return false;
    const from = String(msg.from || '');
    if (!/@(c\.us|lid)$/.test(from)) return false; // ni grupos (@g.us), ni estados, ni canales
    if (msg.type === 'location') return typeof msg.location?.latitude !== 'undefined' && typeof msg.location?.longitude !== 'undefined';
    if (msg.type && msg.type !== 'chat') return false;
    const body = typeof msg.body === 'string' ? msg.body.trim() : '';
    return body.length > 0 && body.length <= CHATBOT_MAX_CHARS;
}

/** Cuerpo que se manda al panel. */
export function buildChatbotPayload(msg, sessionKey, phone) {
    const isLoc = msg.type === 'location';
    const lat = Number(msg.location?.latitude);
    const lng = Number(msg.location?.longitude);
    return {
        sessionKey,
        from: phone,
        name: String(msg._data?.notifyName || '').slice(0, 40),
        kind: isLoc ? 'location' : 'text',
        body: isLoc ? '' : String(msg.body).trim().slice(0, CHATBOT_MAX_CHARS),
        location: isLoc && Number.isFinite(lat) && Number.isFinite(lng)
            ? { lat, lng, label: String(msg.location?.description || msg.body || '').slice(0, 200) }
            : null,
        msgId: msg.id?._serialized || null,
        timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : null,
    };
}

/**
 * Firma (mismo algoritmo que src/lib/whatsapp/chatbot/inbound-auth.ts del panel):
 *   K = HMAC-SHA256(clave compartida, "gastro-chatbot-inbound-v1");  sig = HMAC-SHA256(K, ts + "." + id + "." + cuerpo)
 */
export function signChatbot(sharedKey, rawBody, ts, id) {
    const k = createHmac('sha256', sharedKey).update('gastro-chatbot-inbound-v1').digest();
    return createHmac('sha256', k).update(`${ts}.${id}.${rawBody}`).digest('hex');
}

export function postChatbot(payload, { url, apiKey = process.env.WHATSAPP_BOT_API_KEY } = {}) {
    return new Promise((resolve, reject) => {
        const target = url || load().inboundUrl;
        if (!target || !apiKey) return reject(new Error('chatbot no configurado'));
        const u = new URL(target);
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
                    'x-bs-sig': signChatbot(apiKey, data, ts, id),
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
export async function forwardChatbot(session, msg) {
    try {
        if (!shouldForwardChatbot(msg, session.sessionKey)) return false;
        const phones = await session._resolvePhones([msg.from]);
        const phone = phones.get(msg.from);
        if (!phone) return false;
        await postChatbot(buildChatbotPayload(msg, session.sessionKey, phone));
        return true;
    } catch (e) {
        console.warn(`[chatbot] no pude avisar al panel: ${e.message}`);
        return false;
    }
}
