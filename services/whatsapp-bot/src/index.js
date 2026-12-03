import 'dotenv/config';
import path from 'path';
import fs from 'fs';
import { makeAuth } from './auth.js';
import express from 'express';
import cors from 'cors';
import SessionManager, { sanitizeSessionKey } from './SessionManager.js';
import { isPending, wipeProfile } from './profile.js';
import { logEvent, readEvents } from './events.js';
import { BOOT_ID, volumeMarker } from './diagnostico.js';
import sessionsRouter from './routes/sessions.js';
import messagesRouter from './routes/messages.js';
import chatsRouter from './routes/chats.js';
import chatbotRouter from './routes/chatbot.js';

// Bot de WhatsApp de GastroOS (copia del de Forbice). Mismo diseño que el de Joinfy: un servicio
// aparte con whatsapp-web.js al que el panel le habla por HTTP con x-api-key.
// El bot NO conoce la base de datos: traducir clientes a mensajes es cosa de la app.

// Buffer de logs en memoria para diagnosticar (GET /debug)
const LOG_BUFFER_SIZE = 200;
const logBuffer = [];
const origLog = console.log;
const origError = console.error;
const origWarn = console.warn;

function captureLog(level, args) {
    const msg = args.map(a => {
        if (typeof a === 'string') return a;
        if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack}`;
        try { return JSON.stringify(a); } catch { return String(a); }
    }).join(' ');
    logBuffer.push({ t: new Date().toISOString(), l: level, m: msg });
    if (logBuffer.length > LOG_BUFFER_SIZE) logBuffer.shift();
}

console.log = (...args) => { captureLog('LOG', args); origLog.apply(console, args); };
console.error = (...args) => { captureLog('ERR', args); origError.apply(console, args); };
console.warn = (...args) => { captureLog('WRN', args); origWarn.apply(console, args); };

const app = express();
const PORT = process.env.PORT || 3002;
// Solo escucha en la propia computadora: nadie de la red puede hablarle.
const HOST = process.env.HOST || '127.0.0.1';

const sessionManager = new SessionManager();

// Cierre ordenado
let isShuttingDown = false;
async function shutdown(code = 0) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log('Shutting down, destroying all WhatsApp sessions...');
    try {
        await sessionManager.destroyAll();
    } catch (e) {
        console.error('Error during session cleanup:', e);
    }
    console.log('Bye.');
    process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('uncaughtException', async (err) => {
    console.error('Uncaught Exception:', err);
    if (err.message && (err.message.includes('EADDRINUSE') || err.message.includes('out of memory'))) {
        await shutdown(1);
    }
});
process.on('unhandledRejection', (reason) => {
    // Los errores de protocolo de Puppeteer/Chrome son frecuentes y recuperables
    console.error('Unhandled Rejection (non-fatal):', reason);
});

// CORS cerrado: este bot solo recibe llamadas servidor a servidor desde el
// panel, nunca desde un navegador.
app.use(cors({ origin: false }));
app.use(express.json({ limit: '10mb' }));

// Autorización por privilegio (ver auth.js). La única forma de pasar es un x-api-key válido (Joinfy quitó un atajo por el header Host, que el
// cliente controla). Sin WHATSAPP_BOT_API_KEY el bot rechaza todo y, en producción, ni siquiera arranca (mejor un fallo visible que uno silencioso).
const API_KEY = process.env.WHATSAPP_BOT_API_KEY;
if (!API_KEY) {
    console.error('[BOT] Falta WHATSAPP_BOT_API_KEY: todos los endpoints con clave serán rechazados.');
    if (process.env.NODE_ENV === 'production') process.exit(1);
}
app.use(makeAuth(process.env));

app.set('sessionManager', sessionManager);

app.get('/health', (req, res) => res.json({ ok: true }));

// Tope de envíos por minuto y sesión. Defensa dura contra un bug o un abuso que
// dispare cientos de mensajes y haga que WhatsApp bloquee el número. El ritmo
// fino (segundos entre mensajes, horario, tope diario) lo decide el worker del panel.
const RATE_WINDOW_MS = 60 * 1000;
const RATE_LIMIT = Number(process.env.SEND_RATE_LIMIT_PER_MIN || 40);
const sendRateBuckets = new Map();

function consumeSendQuota(sessionKey) {
    const now = Date.now();
    let bucket = sendRateBuckets.get(sessionKey);
    if (!bucket || now - bucket.windowStart > RATE_WINDOW_MS) {
        bucket = { count: 0, windowStart: now };
        sendRateBuckets.set(sessionKey, bucket);
    }
    if (bucket.count >= RATE_LIMIT) return { ok: false, count: bucket.count };
    bucket.count += 1;
    return { ok: true, count: bucket.count };
}

function sendRateLimit(req, res, next) {
    if (req.method !== 'POST' || !req.path.startsWith('/send')) return next();
    // En /messages la clave la trae el cuerpo; en /chats/:key/send... va en la URL.
    const sessionKey = (req.body && req.body.sessionKey) || req.params.key;
    if (!sessionKey || typeof sessionKey !== 'string') return next();
    const verdict = consumeSendQuota(sessionKey);
    if (!verdict.ok) {
        console.warn(`[rate-limit] sessionKey=${sessionKey} bloqueado (${verdict.count}/${RATE_LIMIT} en ventana)`);
        return res.status(429).json({ success: false, error: 'Rate limit excedido', code: 'rate_limit' });
    }
    next();
}
app.use('/messages', sendRateLimit);
app.use('/chats/:key', sendRateLimit);

app.use('/sessions', sessionsRouter);
app.use('/messages', messagesRouter);
app.use('/chats', chatsRouter);
app.use('/chatbot', chatbotRouter);

// Diario de eventos de las sesiones (sobrevive a los despliegues): GET /events?lines=200
app.get('/events', (req, res) => {
    res.type('text/plain').send(readEvents(Number(req.query.lines) || 200).join('\n') + '\n');
});

// Diagnóstico: logs y estado
app.get('/debug', (req, res) => {
    res.json({
        uptime: process.uptime(),
        memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
        nodeVersion: process.version,
        sessions: sessionManager.getAllSessions(),
        logs: logBuffer.slice(-50),
    });
});

// Sesiones que se vuelven a levantar al arrancar. Cada una levanta su propio Chromium, así que solo
// se restauran las que ya tienen credenciales en disco (un número ya vinculado), nunca las demás.
//   RESTORE_SESSION_KEYS=auto          → todas las que haya en disco (una por negocio vinculado)
//   RESTORE_SESSION_KEYS=barber,otra   → solo esas
const RESTORE = (process.env.RESTORE_SESSION_KEYS || 'auto').trim();

function sessionsOnDisk(dataPath) {
    try {
        return fs.readdirSync(dataPath, { withFileTypes: true })
            .filter(e => e.isDirectory() && e.name.startsWith('session-'))
            .map(e => e.name.slice('session-'.length));
    } catch {
        return [];
    }
}

async function restoreSessions() {
    const dataPath = process.env.WWEBJS_DATA_PATH || path.resolve(process.cwd(), '.wwebjs_auth');
    if (!fs.existsSync(dataPath)) {
        console.log(`[restore] data path ${dataPath} does not exist, skipping`);
        return;
    }
    const keys = RESTORE === 'auto' ? sessionsOnDisk(dataPath) : RESTORE.split(',').map(s => s.trim()).filter(Boolean);
    if (keys.length === 0) console.log('[restore] no hay sesiones con credenciales en disco');
    for (const sessionKey of keys) {
        const dir = path.join(dataPath, `session-${sanitizeSessionKey(sessionKey)}`);
        if (!fs.existsSync(dir)) {
            console.log(`[restore] ${sessionKey}: sin credenciales en disco, hará falta escanear el QR`);
            continue;
        }
        // Un perfil «pendiente» nunca llegó a vincularse (alguien pulsó Conectar y no escaneó): no hay
        // nada que restaurar y, si quedó dañado, arrancarlo en cada reinicio solo gasta un Chromium.
        if (isPending(dir)) {
            console.log(`[restore] ${sessionKey}: perfil sin vincular, se descarta (hará falta escanear el QR)`);
            try { wipeProfile(dir); } catch (e) { console.warn(`[restore] no pude borrar ${sessionKey}: ${e.message}`); }
            continue;
        }
        console.log(`[restore] rehidratando ${sessionKey}...`);
        logEvent(sessionKey, 'restaurando', 'arranque del bot');
        // Una a la vez: abrir 3 Chromium juntos con el disco ocupado (justo después de un despliegue) hacía que WhatsApp Web
        // tardara más de la cuenta y varias sesiones sanas fallaran por tiempo. Cada una espera a que la anterior termine.
        await sessionManager.startSession(sessionKey).catch(err => console.error(`[restore] falló ${sessionKey}:`, err.message));
        await new Promise((r) => setTimeout(r, 3000));
    }
}

const server = app.listen(PORT, HOST, async () => {
    console.log(`GastroOS WhatsApp Bot escuchando en http://${HOST}:${PORT}`);
    // id de arranque + marca del volumen: permiten saber qué instancia escribió cada línea y si el volumen es el de siempre.
    const dataDir = path.dirname(process.env.WWEBJS_DATA_PATH || path.resolve(process.cwd(), '.wwebjs_auth'));
    const vol = volumeMarker(dataDir);
    logEvent('-', 'bot-iniciado', `puerto ${PORT} boot=${BOOT_ID} volumen=${vol.estado}${vol.id ? ':' + vol.id : ''} pid=${process.pid}`);
    if (vol.estado === 'volumen-nuevo-o-vacio' || vol.estado === 'no-disponible') {
        logEvent('-', 'alerta-almacenamiento', `el volumen de sesiones es nuevo, está vacío o no se puede leer (${vol.estado}); no se tomará como desvinculación`);
    }
    try {
        await restoreSessions();
    } catch (err) {
        console.error('Error on boot session restore:', err.message);
    }
});

server.on('error', (err) => {
    console.error('Server error:', err);
    if (err.code === 'EADDRINUSE') process.exit(1);
});

// SUPERVISOR: mantiene viva cada sesión ya vinculada (ver supervisor.js y SessionManager).
//  - Cada minuto comprueba que las sesiones «conectadas» lo estén de verdad; con 3 fallas seguidas las levanta de nuevo.
//  - Ante cualquier desconexión que no sea un LOGOUT, reconecta sola con la MISMA sesión guardada (sin QR), esperando cada
//    vez un poco más. Solo un LOGOUT (WhatsApp desvinculó el aparato) exige escanear otra vez.
//  - Cada 5 minutos, una red de seguridad por si algún evento se perdió.
if (process.env.SELF_HEAL_ENABLED !== 'false') {
    sessionManager.startSupervisor();
    setInterval(() => {
        try { sessionManager.safetyNet(); } catch (e) { console.warn('[supervisor] red de seguridad:', e.message); }
    }, 5 * 60 * 1000).unref?.();
} else {
    console.log('[supervisor] desactivado (SELF_HEAL_ENABLED=false)');
}

// LIMPIEZA: cada hora se borran los perfiles sin vincular que llevan horas sin usarse (alguien pulsó «Conectar» y no escaneó).
// Los vinculados nunca se tocan aquí; las sesiones de barberías borradas o suspendidas las limpia el panel (wa-gc.ts).
setInterval(() => {
    try { sessionManager.gcPending(); } catch (e) { console.warn('[gc] error:', e.message); }
}, 60 * 60 * 1000).unref?.();
setTimeout(() => { try { sessionManager.gcPending(); } catch { /* ya registrado */ } }, 60 * 1000).unref?.();
