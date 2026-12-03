// O15 · Autorización del bot por PRIVILEGIO. Antes una sola clave servía para todo (leer conversaciones, cerrar sesiones, enviar, ver diagnóstico).
//
//   WHATSAPP_BOT_API_KEY    clave COMPLETA: todos los privilegios (la que ya existe; sigue funcionando igual).
//   WHATSAPP_BOT_KEY_SEND   opcional: solo enviar mensajes (/messages/send, /messages/send-image).
//   WHATSAPP_BOT_KEY_STATUS opcional: solo estado y QR de una sesión.
//   WHATSAPP_BOT_KEY_SESSION opcional: abrir, pausar, reanudar y cerrar sesiones, y listar las que hay.
//   WHATSAPP_BOT_KEY_CHATS  opcional: leer y escribir en conversaciones (/chats/*).
//
// /debug y /events (diagnóstico) solo aceptan la clave completa. Una ruta que no se conoce también exige la clave completa (falla cerrado).
// Las claves con alcance solo sirven si el panel (o quien las use) está configurado para pedirlas; separarlas en procesos distintos es lo que
// da el beneficio real. La frontera principal sigue siendo la red: el bot no publica puertos.
import { createHmac, timingSafeEqual } from 'crypto';

export const SCOPES = ['send', 'status', 'session', 'chats'];

const digest = (v) => createHmac('sha256', 'bot-key-cmp').update(String(v ?? '')).digest();
/** Comparación en TIEMPO CONSTANTE. Una clave vacía nunca coincide. */
export const sameKey = (given, want) => {
    if (!want) return false;
    return timingSafeEqual(digest(given), digest(want));
};

/** Qué privilegio exige cada petición. */
export function scopeOf(method, rawPath) {
    const p = String(rawPath || '/').split('?')[0].replace(/\/+$/, '') || '/';
    if (p === '/health') return 'public';
    if (p === '/debug' || p === '/events') return 'diag';
    if (method === 'POST' && (p === '/messages/send' || p === '/messages/send-image' || p === '/messages/typing')) return 'send';
    if (p === '/chats' || p.startsWith('/chats/')) return 'chats';
    if (p === '/sessions' || p === '/sessions/disk') return 'session';
    const m = /^\/sessions\/[^/]+\/(status|qr|check-number|start|logout|pause|resume|pair)$/.exec(p);
    if (m) {
        const read = m[1] === 'status' || m[1] === 'qr' || m[1] === 'check-number';
        if (read && method === 'GET') return 'status';
        if (!read && method === 'POST') return 'session';
    }
    return 'full';
}

/** Formato de una clave de sesión que se acepta (en la URL o en el cuerpo). */
export const SESSION_KEY_RE = /^[A-Za-z0-9_:-]{1,80}$/;

/** Las claves de sesión que vienen en la ruta (/sessions/:key/…, /chats/:key/…). */
export function pathSessionKey(rawPath) {
    const m = /^\/(?:sessions|chats)\/([^/?]+)/.exec(String(rawPath || ''));
    if (!m || m[1] === 'disk') return null;
    try {
        return decodeURIComponent(m[1]);
    } catch {
        return '%';
    }
}

/** @returns {(req, res, next) => void} */
export function makeAuth(env = process.env) {
    const full = env.WHATSAPP_BOT_API_KEY || '';
    const scoped = {
        send: env.WHATSAPP_BOT_KEY_SEND || '',
        status: env.WHATSAPP_BOT_KEY_STATUS || '',
        session: env.WHATSAPP_BOT_KEY_SESSION || '',
        chats: env.WHATSAPP_BOT_KEY_CHATS || '',
    };
    return function auth(req, res, next) {
        const scope = scopeOf(req.method, req.originalUrl || req.url || req.path);
        if (scope === 'public') return next();
        const given = req.headers['x-api-key'];
        const isFull = sameKey(given, full);
        // La clave de sesión de la ruta tiene que tener un formato sano (nada de rutas ni caracteres raros).
        const check = () => {
            const k = pathSessionKey(req.originalUrl || req.url || '');
            if (k !== null && !SESSION_KEY_RE.test(k)) return res.status(400).json({ error: 'bad_session_key' });
            return next();
        };
        if (isFull) return check();
        if (SCOPES.includes(scope) && sameKey(given, scoped[scope])) return check();
        // ¿es una clave válida pero de otro alcance? 403; si no, 401.
        const knownOther = SCOPES.some((s) => sameKey(given, scoped[s]));
        if (knownOther) return res.status(403).json({ error: 'scope_not_allowed' });
        return res.status(401).json({ error: 'api key required' });
    };
}
