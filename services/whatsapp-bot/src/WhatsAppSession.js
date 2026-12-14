import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { EventEmitter } from 'events';
import pkg from 'whatsapp-web.js';
const { Client, LocalAuth, MessageMedia } = pkg;
import { QR_WINDOW_MS, clearPending, isPending, markPending, profileDir, pruneCaches, qrWindowExpired, wipeProfile } from './profile.js';
import { logEvent } from './events.js';
import { GuardedLocalAuth } from './auth-strategy.js';
import { BOOT_ID, nextGeneration, currentGeneration, snapshotProfile, storageAvailable } from './diagnostico.js';
import { READY_STALL_MS, stateIsHealthy } from './supervisor.js';
import { MAX_MEDIA_BYTES, MEDIA_ERRORS, downloadMediaFromStore } from './wa-media.js';
import { forwardInbound } from './inbound.js';
import { forwardChatbot } from './chatbot.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);


// ── Versión de WhatsApp Web ─────────────────────────────────────────────────
// WhatsApp cambia su web cada pocos días y de vez en cuando un cambio rompe a whatsapp-web.js: el bot
// deja de arrancar («Cannot read properties of null (reading 'Socket')» o «Waiting failed»). Pasó el
// 2026-11-23: una versión de la mañana funcionaba y una de la tarde ya no.
//
// Por eso la versión no se fija a ciegas. Al arrancar se prueba, en este orden:
//   1) la última que SÍ funcionó en este servidor (se recuerda en disco),
//   2) las más recientes publicadas (wppconnect-team/wa-version), una por cada ~día hacia atrás,
//   3) una conocida y probada.
// Si arrancar falla con ese tipo de error, el siguiente intento usa la siguiente de la lista (hasta 4).
// WA_WEB_VERSION_URL fuerza una concreta y desactiva todo esto.
const WA_REPO = 'https://raw.githubusercontent.com/wppconnect-team/wa-version/main/';
const WA_KNOWN_GOOD = '2.3000.1055832065-alpha'; // probada con whatsapp-web.js 1.34.8 el 2026-11-23
const WA_VERSION_RE = /^2\.\d+\.\d+(-alpha|-beta)?$/; // nada que venga de la red se usa tal cual en una dirección
const VERSION_ERROR_RE = /Waiting failed|reading 'Socket'|auth timeout|timed out/i;
const MAX_VERSION_TRIES = 4;
const OPEN_ERROR_MSG = 'No se pudo abrir WhatsApp Web. Pulsa «Reintentar conexión» para intentarlo de nuevo.';
const RETRYING_MSG = 'WhatsApp Web no abrió esta vez. Se reintenta solo cada pocos minutos; si quieres forzarlo ahora, pulsa «Reintentar conexión».';
const LOGGED_OUT_MSG = 'WhatsApp cerró la sesión de este número (se desvinculó desde el teléfono o WhatsApp la revocó). Vuelve a vincularlo: escribe el número y pide tu código.';
const QR_EXPIRED_MSG = `Pasaron ${Math.round(QR_WINDOW_MS / 60000)} minutos sin vincular. Pide un código nuevo para intentarlo otra vez.`;
const versionTry = new Map(); // sessionKey -> intento actual (0 = el primero)

const goodVersionFile = () => path.join(sessionsPath(), '.wa-version-ok.json');

async function versionCandidates() {
    const out = [];
    const add = (v) => {
        if (typeof v === 'string' && WA_VERSION_RE.test(v) && !out.some((x) => x.v === v)) out.push({ v, url: `${WA_REPO}html/${v}.html` });
    };
    try {
        add(JSON.parse(fs.readFileSync(goodVersionFile(), 'utf8')).v);
    } catch { /* aún no hay una recordada */ }
    try {
        const r = await fetch(`${WA_REPO}versions.json`, { signal: AbortSignal.timeout(8000) });
        const j = await r.json();
        const now = Date.now();
        const vs = (j.versions || [])
            .filter((x) => !x.beta && Date.parse(x.expire) > now)
            .sort((a, b) => Date.parse(b.released) - Date.parse(a.released));
        let last = Infinity;
        for (const x of vs) {
            const t = Date.parse(x.released);
            if (t < last - 20 * 3600_000) { add(x.version); last = t; }
            if (out.length >= 6) break;
        }
    } catch (e) {
        console.warn(`No pude consultar las versiones de WhatsApp Web (${e.message}); uso la conocida.`);
    }
    add(WA_KNOWN_GOOD);
    return out;
}

/** La versión que toca probar ahora para esta sesión. */
async function pickVersion(sessionKey) {
    if (process.env.WA_WEB_VERSION_URL) return { v: 'forzada', url: process.env.WA_WEB_VERSION_URL };
    const list = await versionCandidates();
    const i = Math.min(versionTry.get(sessionKey) || 0, list.length - 1);
    console.log(`Versión de WhatsApp Web para ${sessionKey}: ${list[i].v} (opción ${i + 1} de ${list.length})`);
    return list[i];
}

function rememberGoodVersion(sessionKey, v) {
    versionTry.delete(sessionKey);
    if (!v || v === 'forzada') return;
    try {
        fs.mkdirSync(sessionsPath(), { recursive: true });
        fs.writeFileSync(goodVersionFile(), JSON.stringify({ v, at: new Date().toISOString() }));
    } catch (e) {
        console.warn(`No pude recordar la versión que funciona: ${e.message}`);
    }
}

/** Carpeta donde LocalAuth guarda las sesiones (WWEBJS_DATA_PATH, o .wwebjs_auth junto al bot). */
function sessionsPath() {
    return process.env.WWEBJS_DATA_PATH
        ? process.env.WWEBJS_DATA_PATH
        : path.resolve(__dirname, '..', '.wwebjs_auth');
}

/** "event:abc-123" -> "event_abc_123": seguro como clientId de LocalAuth. */
function sanitizeSessionKey(sessionKey) {
    return String(sessionKey).replace(/[^a-zA-Z0-9]/g, '_');
}

function withTimeout(promise, ms, label = 'Operation') {
    return Promise.race([
        promise,
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
        ),
    ]);
}

/**
 * Busca un navegador ya instalado. Orden: la variable de entorno, Chrome, Edge
 * y Chromium, en Windows, macOS y Linux. Devuelve null si no hay ninguno.
 */
export function findBrowser() {
    const fromEnv = process.env.PUPPETEER_EXECUTABLE_PATH;
    if (fromEnv) {
        try { fs.accessSync(fromEnv, fs.constants.X_OK); return fromEnv; }
        catch { console.warn(`PUPPETEER_EXECUTABLE_PATH no es ejecutable: ${fromEnv}`); }
    }
    const pf = process.env['PROGRAMFILES'] || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const local = process.env['LOCALAPPDATA'] || '';
    const candidates = [
        // Windows
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        // macOS
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        // Linux
        '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    ].filter(Boolean);
    for (const c of candidates) {
        try { fs.accessSync(c, fs.constants.F_OK); return c; } catch { /* siguiente */ }
    }
    return null;
}

class WhatsAppSession extends EventEmitter {
    constructor(sessionKey) {
        super();
        this.sessionKey = sessionKey;
        this.clientId = sanitizeSessionKey(sessionKey);
        this.client = null;
        this.initializing = false;
        this.isConnected = false;
        this.lastQr = null;
        this.lastReadyAt = null;
        this.lastError = null;
        this.phoneNumber = null;
        this.pushname = null;
        this.platform = null;
        this._lidPhones = new Map(); // código interno de WhatsApp (@lid) -> teléfono real; no cambia, se recuerda
        // Vincular con código (no con QR): el número que se va a vincular y, si WhatsApp no dio el código, por qué.
        this.pairPhone = null;
        this.pairError = null;
    }

    /**
     * Número a vincular con código. Se guarda ANTES de abrir WhatsApp Web: con él, la librería arranca en modo código
     * (pairWithPhoneNumber) y nunca en modo QR. Pedir el código encima del modo QR NO sirve: el QR se sigue renovando por
     * dentro y rompe el enlace (el celular se queda en «Iniciando sesión», visto el 29-nov con Rizzi).
     */
    setPairPhone(phone) {
        this.pairPhone = phone;
        this.pairError = null;
    }

    async initialize() {
        if (this.initializing) {
            console.log(`Session ${this.sessionKey} already initializing, skipping.`);
            return;
        }
        if (this.client && this.isConnected) {
            console.log(`Session ${this.sessionKey} already connected, skipping.`);
            return;
        }

        this.initializing = true;
        // Generación de ESTE cliente: un evento tardío de un cliente viejo no puede actuar sobre el perfil del vigente (ver _onLoggedOut).
        this.generation = nextGeneration(this.sessionKey);
        logEvent(this.sessionKey, 'cliente-creado', `gen=${this.generation} boot=${BOOT_ID}`);
        this.lastError = null;
        this.lastQr = null;
        this.pairing = null;
        this._qrExpired = false;
        this._qrStartedAt = null;
        this.loggedOut = false;
        console.log(`Initializing WhatsApp client for session ${this.sessionKey}...`);

        const chromePath = findBrowser();
        if (!chromePath) {
            this.lastError = 'No encontré Chrome ni Edge. Instala uno o define PUPPETEER_EXECUTABLE_PATH en services/whatsapp-bot/.env';
            console.error(this.lastError);
            this.initializing = false;
            return;
        }
        console.log(`Using browser: ${chromePath}`);

        const dataPath = sessionsPath();
        this._qrCount = 0;

        // La sesión vive en disco (LocalAuth). Solo se borra tras un auth_failure explícito.
        const sessionDir = profileDir(dataPath, this.clientId);
        this._sessionDir = sessionDir;
        if (fs.existsSync(sessionDir)) {
            console.log(`Found existing session data at: ${sessionDir} - reusing for persistence${isPending(sessionDir) ? ' (aún sin vincular)' : ''}`);
            // Candados de Chromium que quedaron de una ejecución anterior.
            for (const lockFile of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
                const lockPath = path.join(sessionDir, lockFile);
                try {
                    fs.lstatSync(lockPath);
                    fs.unlinkSync(lockPath);
                    console.log(`Removed stale Chrome lock: ${lockFile}`);
                } catch (e) {
                    if (e.code !== 'ENOENT') console.warn(`Could not remove lock file ${lockFile}: ${e.message}`);
                }
            }
            // Con el navegador cerrado se aprovecha para borrar sus cachés desechables (centenares de MB que se regeneran
            // solos). La sesión en sí no se toca. Ver profile.js.
            const freed = pruneCaches(sessionDir);
            if (freed > 0) {
                console.log(`Cachés desechables borrados para ${this.sessionKey}: ${(freed / 1048576).toFixed(0)} MB`);
                logEvent(this.sessionKey, 'cache-limpio', `${(freed / 1048576).toFixed(0)} MB`);
            }
        } else {
            console.log(`No existing session data - will need QR scan`);
            // Perfil nuevo: «pendiente» hasta que WhatsApp confirme la vinculación (ver profile.js).
            try { markPending(sessionDir); } catch (e) { console.warn(`No pude marcar el perfil como pendiente: ${e.message}`); }
        }

        this._version = await pickVersion(this.sessionKey);
        try {
            this.client = new Client({
                authStrategy: new GuardedLocalAuth({ clientId: this.clientId, dataPath }, {
                    beforeLogout: (dir) => this._beforeProfileDelete('libreria', dir),
                    afterLogout: () => logEvent(this.sessionKey, 'perfil-borrado-por-libreria', `gen=${this.generation}`),
                }),

                // La versión de WhatsApp Web que toca probar (ver pickVersion).
                webVersionCache: { type: 'remote', remotePath: this._version.url },

                // Holgado a propósito: justo después de un despliegue (o con el disco ocupado) abrir WhatsApp Web
                // tarda más de 60 s sin que nada esté roto, y ese «Waiting failed» dejaba sesiones sanas caídas.
                authTimeoutMs: Number(process.env.WWEBJS_AUTH_TIMEOUT_MS || 120000),
                // Vincular con código (la única forma que ofrece el panel): WhatsApp da un código de 8 letras, lo renueva cada 3 min
                // y manda (a veces) una notificación al celular. Sin número no se abre en modo código.
                ...(this.pairPhone ? { pairWithPhoneNumber: { phoneNumber: this.pairPhone, showNotification: true, intervalMs: 180000 } } : {}),
                qrMaxRetries: 50,
                bypassCSP: true,
                // El User-Agent por defecto es viejo y WhatsApp se niega a servir su app.
                userAgent:
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',

                puppeteer: {
                    headless: 'new',
                    executablePath: chromePath,
                    timeout: Number(process.env.WWEBJS_LAUNCH_TIMEOUT_MS || 90000),
                    args: [
                        '--no-sandbox',
                        '--disable-setuid-sandbox',
                        '--disable-dev-shm-usage',
                        '--disable-gpu',
                        '--disable-extensions',
                        '--disable-software-rasterizer',
                        '--disable-accelerated-2d-canvas',
                        '--no-first-run',
                        // Sin esto, el navegador sin ventana puede «dormir» la página de WhatsApp Web y dejar de recibir.
                        '--disable-background-timer-throttling',
                        '--disable-backgrounding-occluded-windows',
                        '--disable-renderer-backgrounding',
                        // Que no crezcan solos en disco (ver profile.js): caché HTTP acotado y sin actualizar componentes.
                        '--disk-cache-size=33554432',
                        '--media-cache-size=1',
                        '--disable-component-update',
                    ],
                },
            });

            if (!this.client || typeof this.client.on !== 'function') {
                throw new Error('Client instance is broken (missing .on)');
            }

            // QR: se abandona tras 50 sin escanear (unos 25 minutos).
            this.client.on('qr', (qr) => {
                if (this._qrExpired) return;
                rememberGoodVersion(this.sessionKey, this._version?.v); // si hay QR, esta versión sirve
                if (this._qrStartedAt == null) this._qrStartedAt = Date.now();
                // Se deja de renovar el QR pasada la ventana: nadie lo está mirando y cada QR vivo
                // mantiene un Chromium abierto. El panel ofrece «Reconectar WhatsApp».
                if (qrWindowExpired(this._qrStartedAt)) {
                    this._expireQr().catch(() => { /* ya registrado */ });
                    return;
                }
                this._qrCount++;
                console.log(`QR generated for session ${this.sessionKey} (attempt ${this._qrCount})`);
                this.lastQr = qr;
                this.isConnected = false;
                this.emit('qr', qr);
            });

            // Código de vinculación (en vez del QR): WhatsApp lo renueva cada ~3 minutos mientras no se use.
            this.client.on('code', (code) => {
                if (this._qrExpired || !this.pairPhone) return;
                rememberGoodVersion(this.sessionKey, this._version?.v); // si da código, esta versión sirve
                if (this._qrStartedAt == null) this._qrStartedAt = Date.now();
                // Misma ventana que tenía el QR: pasado el tiempo sin vincular se detiene (cada sesión esperando es un Chromium abierto).
                if (qrWindowExpired(this._qrStartedAt)) {
                    this._expireQr().catch(() => { /* ya registrado */ });
                    return;
                }
                const first = !this.pairing;
                this.pairing = { phone: this.pairPhone, code: String(code), at: Date.now() };
                this.pairError = null;
                this.isConnected = false;
                if (first) logEvent(this.sessionKey, 'codigo-vinculacion', `número terminado en ${this.pairPhone.slice(-4)}`);
                this.emit('code');
            });

            this.client.on('authenticated', () => {
                rememberGoodVersion(this.sessionKey, this._version?.v);
                console.log(`Authenticated: session ${this.sessionKey}`);
                try { clearPending(sessionDir); } catch (e) { console.warn(`No pude quitar la marca de pendiente: ${e.message}`); }
                this.lastQr = null;
                this.pairing = null;
                this.pairPhone = null;
                this.emit('authenticated');
                // Vigilante: si tras reconocerla WhatsApp Web no termina de abrir, se avisa para levantarla de nuevo (ver READY_STALL_MS).
                clearTimeout(this._readyWatch);
                const gen = this.generation;
                this._readyWatch = setTimeout(() => {
                    if (this.isConnected || !this.client || currentGeneration(this.sessionKey) !== gen) return;
                    console.warn(`[supervisor] ${this.sessionKey}: autenticada pero sin abrir en ${READY_STALL_MS / 60000} min`);
                    logEvent(this.sessionKey, 'atascada', `autenticada pero WhatsApp Web no terminó de abrir gen=${gen}`);
                    this.emit('stalled');
                }, READY_STALL_MS);
                this._readyWatch.unref?.();
            });

            this.client.on('ready', () => {
                console.log(`Ready: session ${this.sessionKey}`);
                this.isConnected = true;
                this.lastReadyAt = new Date();
                clearTimeout(this._readyWatch);
                this.lastQr = null;
                this.pairing = null;
                this.pairPhone = null;
                const info = this.client.info;
                this.phoneNumber = info?.wid?.user || null;
                this.pushname = info?.pushname || null;
                this.platform = info?.platform || 'Web';
                console.log(`Connected as: ${this.pushname} (${this.phoneNumber}) on ${this.platform}`);
                logEvent(this.sessionKey, 'ready', `${this.platform || ''} versión WA ${this._version?.v || '?'} gen=${this.generation}`);
                void this._instrumentOrigins();
                this.emit('ready');
            });

            // Mensajes que llegan: solo el WhatsApp de la empresa reenvía respuestas cortas al panel (ver inbound.js).
            this.client.on('message', (msg) => {
                void forwardInbound(this, msg);
                void forwardChatbot(this, msg);
            });

            this.client.on('disconnected', (reason) => {
                console.log(`Disconnected: session ${this.sessionKey} - ${reason}`);
                this.isConnected = false;
                logEvent(this.sessionKey, 'desconectado', `${String(reason)} gen=${this.generation} vigente=${currentGeneration(this.sessionKey) === this.generation}`);
                this.emit('disconnected', reason);
                // Tope interno de la librería: se trata igual que el fin de la ventana de QR.
                if (reason === 'Max qrcode retries reached') this._expireQr().catch(() => { /* ya registrado */ });
                // WhatsApp (o el teléfono) desvinculó este dispositivo: la sesión guardada ya no sirve para nada.
                if (reason === 'LOGOUT') this._onLoggedOut().catch(() => { /* ya registrado */ });
            });

            this.client.on('auth_failure', async (msg) => {
                this.isConnected = false;
                this.lastError = `Falló la autenticación: ${msg}. Desconecta y vuelve a vincular.`;
                console.error(`Auth failure for session ${this.sessionKey}:`, msg);
                // Se borra la sesión vieja para que el próximo emparejamiento sea limpio.
                try {
                    const staleDir = sessionDir;
                    if (fs.existsSync(staleDir)) {
                        console.log(`Cleaning stale session data: ${staleDir}`);
                        fs.rmSync(staleDir, { recursive: true, force: true });
                    }
                } catch (cleanErr) {
                    console.error(`Could not clean session data:`, cleanErr.message);
                }
                this.emit('disconnected', 'auth_failure');
            });

            console.log(`Launching browser for session ${this.sessionKey}...`);
            await Promise.race([
                this.client.initialize(),
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('client.initialize() timed out after 200s')), 200000)
                ),
            ]);
            console.log(`Client initialized for session ${this.sessionKey}`);
        } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err || 'Unknown error');
            console.error(`Error initializing client for ${this.sessionKey}:`, errMsg);
            this.isConnected = false;
            // Si el QR ya había caducado, este error es solo el navegador cerrándose a propósito.
            if (this._qrExpired) {
                this.lastError = QR_EXPIRED_MSG;
                return;
            }
            // Cerrar el Chromium del intento fallido: sin esto cada fallo dejaba uno abierto.
            await this.destroy().catch(() => { /* ya registrado */ });
            // ¿Esta sesión ya estuvo vinculada? Se mide ANTES de borrar nada: decide si se reintenta sola.
            const linked = !isPending(sessionDir);
            logEvent(this.sessionKey, 'fallo-al-abrir', errMsg);
            // El detalle técnico queda en el log; el dueño ve un mensaje claro (y el botón para reintentar).
            this.lastError = linked ? RETRYING_MSG : OPEN_ERROR_MSG;
            // Un perfil que nunca se vinculó no tiene nada que perder: se borra para que el siguiente
            // intento arranque limpio (un perfil dañado era justo lo que dejaba esto atascado).
            try {
                if (!linked) {
                    wipeProfile(sessionDir);
                    console.log(`Perfil sin vincular borrado para ${this.sessionKey}; el siguiente intento empieza limpio.`);
                }
            } catch (e) {
                console.warn(`No pude borrar el perfil sin vincular de ${this.sessionKey}: ${e.message}`);
            }
            // Si parece que esta versión de WhatsApp Web rompió la librería, se reintenta solo con la
            // siguiente de la lista. Al agotarlas se PARA (decide el dueño con «Reconectar») y el contador
            // se reinicia: el próximo intento manual vuelve a empezar por la mejor versión.
            const tries = (versionTry.get(this.sessionKey) || 0) + 1;
            if (!process.env.WA_WEB_VERSION_URL && VERSION_ERROR_RE.test(errMsg) && tries < MAX_VERSION_TRIES) {
                versionTry.set(this.sessionKey, tries);
                console.log(`Reintento ${tries + 1} de ${MAX_VERSION_TRIES} para ${this.sessionKey} con otra versión de WhatsApp Web...`);
                this.emit('retry_version');
            } else {
                versionTry.delete(this.sessionKey);
                // Una sesión ya vinculada NO se abandona: el supervisor la vuelve a levantar sola con espera creciente
                // (SessionManager). Una sin vincular espera a que el dueño pulse «Reconectar».
                console.error(`Sin más reintentos inmediatos para ${this.sessionKey}${linked ? ': el supervisor volverá a intentarlo' : ': espera a que el dueño pulse «Reconectar»'}.`);
                this.emit('open_failed', { linked });
            }
        } finally {
            this.initializing = false;
        }
    }

    // IMPORTANTE (diagnosticado en producción por Joinfy, 2026-10-21): con
    // whatsapp-web.js 1.34.7, `client.sendMessage(...)` hacia un número
    // resuelto a @lid ENVÍA el mensaje (llega, ack 2) pero devuelve
    // `undefined` en lugar del mensaje. Leer `result.id` lanzaba un TypeError,
    // el `catch` lo tomaba por fallo de getNumberId y reintentaba directo al
    // @c.us, que falla con "No LID for user": el bot contestaba 500 de un
    // mensaje que SÍ salió y el reintento lo duplicaba.
    //   `null`      -> no se pudo abrir el chat (fallo real)
    //   `undefined` -> enviado, sin id
    //
    // `sendSeen: false` en todos los envíos: el bot no lee chats, así que
    // marcarlos como vistos no hace falta.
    /**
     * ¿Ese número tiene WhatsApp? Misma consulta que hace sendMessage antes de enviar (getNumberId),
     * así el panel puede avisar de un número mal escrito ANTES de guardar el pedido. No envía nada.
     */
    async checkNumber(phone) {
        this._assertReady();
        const formatted = this._formatPhone(phone);
        const numberId = await this.client.getNumberId(formatted.replace('@c.us', ''));
        return { registered: !!numberId };
    }

    /** Muestra «escribiendo…» en el chat del cliente (dura unos segundos o hasta que se manda el mensaje). No envía nada. */
    async sendTyping(phone) {
        this._assertReady();
        const formatted = this._formatPhone(phone);
        const numberId = await this.client.getNumberId(formatted.replace('@c.us', ''));
        if (!numberId) return { success: false };
        const chat = await this.client.getChatById(numberId._serialized);
        await chat.sendStateTyping();
        return { success: true };
    }

    async sendMessage(phone, message) {
        this._assertReady();
        const formatted = this._formatPhone(phone);
        console.log(`Sending message to ${formatted}...`);

        // Con topes de tiempo: si WhatsApp Web se está reconectando, la página no responde y la librería esperaría 180 s
        // (el panel ya habría abandonado la petición). Mejor fallar pronto con un error claro que dejar el envío colgado.
        const BUSY = 'WhatsApp se está reconectando. Intenta de nuevo en un minuto.';
        try {
            const numberId = await withTimeout(this.client.getNumberId(formatted.replace('@c.us', '')), 20000, 'getNumberId');
            if (!numberId) {
                console.warn(`Number ${formatted} is not registered on WhatsApp`);
                throw new Error(`Number ${phone} is not registered on WhatsApp`);
            }
            const result = await withTimeout(this.client.sendMessage(numberId._serialized, message, { sendSeen: false }), 40000, 'sendMessage');
            if (result === null) throw new Error(`No se pudo abrir el chat de ${phone}`);
            return { success: true, messageId: result?.id?._serialized ?? null };
        } catch (err) {
            const msg = String(err?.message || '');
            if (msg.includes('not registered') || msg.includes('No se pudo abrir el chat')) throw err;
            // Tiempo agotado: la página está ocupada. No se reintenta (el mensaje podría salir dos veces).
            if (/timed out|timeout/i.test(msg)) {
                console.warn(`Envío sin respuesta a ${formatted}: ${msg}`);
                throw new Error(BUSY);
            }
            console.warn(`getNumberId failed, trying direct send: ${msg}`);
            const result = await withTimeout(this.client.sendMessage(formatted, message, { sendSeen: false }), 40000, 'sendMessage directo')
                .catch((e) => { throw new Error(/timed out|timeout/i.test(String(e?.message)) ? BUSY : e.message); });
            if (result === null) throw new Error(`No se pudo abrir el chat de ${phone}`);
            return { success: true, messageId: result?.id?._serialized ?? null };
        }
    }

    /** Imagen en base64 con texto de pie. No necesita que nada sea público. */
    async sendImage(phone, caption, base64Data, filename, mimetype) {
        this._assertReady();
        const media = new MessageMedia(mimetype || 'image/png', base64Data, filename || 'imagen.png');
        const formatted = this._formatPhone(phone);
        console.log(`Sending image "${filename}" to ${formatted}...`);

        // Igual que en sendMessage: primero se resuelve el chat con getNumberId.
        // Mandar directo al @c.us falla con "No LID for user" en el WhatsApp Web actual.
        const numberId = await this.client.getNumberId(formatted.replace('@c.us', '')).catch(() => null);
        if (!numberId) throw new Error(`Number ${phone} is not registered on WhatsApp`);
        const result = await this.client.sendMessage(numberId._serialized, media, { caption: caption || '', sendSeen: false });
        if (result === null) throw new Error(`No se pudo abrir el chat de ${phone}`);
        return { success: true, messageId: result?.id?._serialized ?? null };
    }

    /** Cierre real de WhatsApp: desvincula el dispositivo Y borra LocalAuth. */
    async logout() {
        try {
            this.isConnected = false;
            if (this.client) {
                console.log(`Logging out WhatsApp session for ${this.sessionKey}...`);
                await withTimeout(this.client.logout(), 15000, `client.logout(${this.sessionKey})`);
            }
        } catch (err) {
            console.error(`Error logging out client ${this.sessionKey}:`, err.message);
        } finally {
            try {
                if (this.client) {
                    await withTimeout(this.client.destroy(), 10000, `client.destroy(${this.sessionKey}) after logout`);
                }
            } catch (destroyErr) {
                console.error(`Error destroying after logout ${this.sessionKey}:`, destroyErr.message);
            }
            this.client = null;
            this.initializing = false;
        }
    }

    /**
     * ¿La sesión «conectada» lo está de verdad? Una página colgada o un navegador caído no avisan: el bot seguiría
     * creyendo que está conectado y los mensajes no saldrían. Se pregunta a WhatsApp Web por su estado.
     * @returns {Promise<{ ok: boolean, why?: string, fatal?: boolean, skipped?: boolean }>}
     */
    async probe() {
        if (!this.isConnected || !this.client) return { ok: true, skipped: true };
        try {
            // Página o navegador cerrados: no hay nada que esperar (fatal), se levanta de nuevo en la misma vuelta.
            if (this.client.pupPage?.isClosed?.()) return { ok: false, fatal: true, why: 'la página de WhatsApp Web se cerró' };
            if (this.client.pupBrowser?.isConnected?.() === false) return { ok: false, fatal: true, why: 'el navegador se cerró' };
            const state = await withTimeout(this.client.getState(), 20000, 'estado de WhatsApp Web');
            return stateIsHealthy(state) ? { ok: true } : { ok: false, why: `estado ${state}` };
        } catch (e) {
            return { ok: false, why: e.message };
        }
    }

    /**
     * WhatsApp cerró la sesión (LOGOUT). Lo que queda en disco es un perfil muerto: arrancar con él se atasca
     * («Waiting failed») y el panel solo mostraba un error. Se borra, se avisa con la causa real y NO se reinicia solo:
     * hace falta volver a escanear el QR, y eso lo decide el dueño con «Reconectar WhatsApp».
     */
    async _onLoggedOut() {
        if (this.loggedOut) return;
        // Un LOGOUT tardío de un cliente VIEJO (ya reemplazado) no describe la sesión vigente: no se toca su perfil.
        if (currentGeneration(this.sessionKey) !== this.generation) {
            logEvent(this.sessionKey, 'logout-tardio-ignorado', `gen=${this.generation} vigente=${currentGeneration(this.sessionKey)}`);
            return;
        }
        this.loggedOut = true;
        this.lastLogoutAt = new Date();
        console.warn(`WhatsApp cerró la sesión de ${this.sessionKey} (LOGOUT): se borra el perfil y espera un QR nuevo.`);
        logEvent(this.sessionKey, 'logout-de-whatsapp', 'perfil borrado; hace falta escanear el QR');
        this.lastQr = null;
        this.isConnected = false;
        this.lastError = LOGGED_OUT_MSG;
        await this.destroy();
        try {
            // Motivo y estado ANTES de borrar (solo metadatos: nunca el contenido del perfil).
            const d = this._beforeProfileDelete('bot', this._sessionDir);
            if (this._sessionDir && d.allow) {
                wipeProfile(this._sessionDir);
                logEvent(this.sessionKey, 'perfil-borrado', `gen=${this.generation} por=logout-de-whatsapp`);
            }
        } catch (e) {
            console.warn(`No pude borrar el perfil de ${this.sessionKey}: ${e.message}`);
        }
        this.emit('logged_out');
    }

    /**
     * Se acabó la ventana de QR sin que lo escanearan: se deja de generar códigos, se cierra el
     * navegador y se quita el QR viejo (el panel no debe mostrar uno caducado). El perfil, que nunca
     * se vinculó, se borra. El panel muestra el aviso y el botón «Generar QR nuevo».
     */
    async _expireQr() {
        if (this._qrExpired) return;
        this._qrExpired = true;
        console.log(`QR expirado para ${this.sessionKey}: se deja de renovar hasta que el dueño pida uno nuevo.`);
        logEvent(this.sessionKey, 'qr-caducado', 'nadie vinculó en la ventana');
        this.lastQr = null;
        this.pairing = null;
        this.pairPhone = null;
        this.isConnected = false;
        this.lastError = QR_EXPIRED_MSG;
        await this.destroy();
        try {
            if (this._sessionDir && isPending(this._sessionDir)) wipeProfile(this._sessionDir);
        } catch (e) {
            console.warn(`No pude borrar el perfil sin vincular de ${this.sessionKey}: ${e.message}`);
        }
        this.emit('qr_expired');
    }

    /**
     * ¿Se puede borrar el perfil ahora? Registra el motivo ANTES. No borra si el evento es de un cliente viejo o si el
     * almacenamiento no está disponible (volumen ausente o sin permiso de escritura: eso no es una desvinculación).
     */
    _beforeProfileDelete(quien, dir) {
        const gen = this.generation;
        if (currentGeneration(this.sessionKey) !== gen) {
            logEvent(this.sessionKey, 'borrado-omitido', `quien=${quien} causa=cliente-viejo gen=${gen} vigente=${currentGeneration(this.sessionKey)}`);
            return { allow: false };
        }
        if (!storageAvailable(sessionsPath())) {
            logEvent(this.sessionKey, 'borrado-omitido', `quien=${quien} causa=almacenamiento-no-disponible gen=${gen}`);
            this.lastError = 'Problema de almacenamiento del servidor: no se borró la sesión. Avisa al soporte.';
            return { allow: false };
        }
        const snap = snapshotProfile(dir);
        logEvent(this.sessionKey, 'perfil-antes-de-borrar', `quien=${quien} gen=${gen} existe=${snap.exists} archivos=${snap.files} kb=${snap.kb} pendiente=${snap.pending}`);
        return { allow: true };
    }

    /**
     * Registra DE DÓNDE viene un cierre de sesión dentro de WhatsApp Web: el comando local («logout») o el que llega del
     * teléfono/servidor («logout_from_bridge»), más los cambios de estado de la conexión. La librería solo informa «LOGOUT»;
     * esto es lo que faltaba para distinguir causas en una recurrencia. Nunca debe tumbar la sesión.
     */
    async _instrumentOrigins() {
        try {
            const page = this.client?.pupPage;
            if (!page) return;
            if (!this._originBound) {
                await page.exposeFunction('__fbOrigen', (kind, detail) => {
                    logEvent(this.sessionKey, 'origen-wa', `${String(kind).slice(0, 40)} ${String(detail || '').slice(0, 40)} gen=${this.generation}`);
                });
                this._originBound = true;
            }
            await page.evaluate(() => {
                if (window.__fbEnganchado) return;
                window.__fbEnganchado = true;
                const Cmd = window.require('WAWebCmd').Cmd;
                const Socket = window.require('WAWebSocketModel').Socket;
                Cmd.on('logout', () => window.__fbOrigen('cmd-logout', ''));
                Cmd.on('logout_from_bridge', () => window.__fbOrigen('cmd-logout_from_bridge', ''));
                Socket.on('change:state', (_a, st) => window.__fbOrigen('estado', String(st)));
            });
        } catch (e) {
            /* sin instrumentación: la sesión sigue igual */
        }
    }

    /** Cierra el navegador con tope de tiempo (si Chrome se cuelga, se sigue igual). */
    async destroy() {
        clearTimeout(this._readyWatch);
        try {
            this.isConnected = false;
            if (this.client) {
                await withTimeout(this.client.destroy(), 15000, `client.destroy(${this.sessionKey})`);
            }
        } catch (err) {
            console.error(`Error destroying client ${this.sessionKey}:`, err.message);
        } finally {
            this.client = null;
            this.initializing = false;
        }
    }

    // ── Lectura de conversaciones (soporte) ─────────────────────────────────
    // Solo lectura y en vivo: no se marca nada como leído y no se guarda nada en disco.
    // El panel solo llama esto si el dueño de la barbería dio permiso.
    /**
     * Teléfonos reales a partir de ids de WhatsApp. WhatsApp ya no usa el teléfono como identificador: la mayoría de
     * los chats son «@lid» (un código interno de 13-15 dígitos que NO es un número). Mostrarlo tal cual daba números
     * inventados. Aquí se traduce al teléfono real (null si WhatsApp no lo revela: nunca se muestra el código).
     * @returns {Map<string, string|null>} id -> dígitos del teléfono (con lada de país)
     */
    async _resolvePhones(ids) {
        const out = new Map();
        const todo = [];
        for (const id of new Set(ids.filter(Boolean))) {
            if (id.endsWith('@c.us')) out.set(id, id.replace(/@.*/, ''));
            else if (id.endsWith('@lid')) {
                const hit = this._lidPhones.get(id);
                if (hit) out.set(id, hit);
                else todo.push(id);
            }
        }
        for (let i = 0; i < todo.length; i += 40) {
            const part = todo.slice(i, i + 40);
            let res = [];
            try {
                res = await withTimeout(this.client.getContactLidAndPhone(part), 25000, 'resolver teléfonos');
            } catch (e) {
                console.warn(`[chats] ${this.sessionKey}: no pude traducir ${part.length} códigos a teléfono: ${e.message}`);
            }
            part.forEach((id, k) => {
                const digits = res[k]?.pn ? String(res[k].pn).replace(/@.*/, '') : null;
                if (digits && /^\d{7,15}$/.test(digits)) {
                    this._lidPhones.set(id, digits);
                    out.set(id, digits);
                } else out.set(id, null);
            });
        }
        return out;
    }

    async listChats(limit = 60) {
        this._assertReady();
        const all = await this.client.getChats();
        const chats = all.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)).slice(0, Math.max(1, Math.min(1000, limit)));
        const phones = await this._resolvePhones(chats.filter((c) => !c.isGroup).map((c) => c.id._serialized));
        return chats
            .map((c) => {
                const m = c.lastMessage;
                const phone = c.isGroup ? null : (phones.get(c.id._serialized) ?? null);
                return {
                    id: c.id._serialized,
                    // Sin nombre guardado se muestra el teléfono real; nunca el código interno.
                    name: c.name && c.name !== c.id.user ? c.name : phone || '',
                    phone,
                    isGroup: !!c.isGroup,
                    unread: c.unreadCount || 0,
                    timestamp: (c.timestamp || 0) * 1000,
                    last: m ? { body: this._preview(m), fromMe: !!m.fromMe, timestamp: (m.timestamp || 0) * 1000 } : null,
                };
            });
    }

    async chatMessages(chatId, limit = 60) {
        this._assertReady();
        const chat = await this.client.getChatById(chatId);
        const msgs = await chat.fetchMessages({ limit: Math.max(1, Math.min(1000, limit)) });
        // Teléfono real de la conversación y, en grupos, de cada persona que escribe.
        const phones = await this._resolvePhones(chat.isGroup ? msgs.filter((m) => !m.fromMe).map((m) => m.author) : [chat.id._serialized]);
        const chatPhone = chat.isGroup ? null : (phones.get(chat.id._serialized) ?? null);
        return {
            id: chat.id._serialized,
            name: chat.name && chat.name !== chat.id.user ? chat.name : chatPhone || '',
            phone: chatPhone,
            isGroup: !!chat.isGroup,
            messages: msgs.map((m) => ({
                id: m.id._serialized,
                fromMe: !!m.fromMe,
                author: chat.isGroup && !m.fromMe ? (phones.get(m.author) ?? null) : null,
                body: this._preview(m),
                type: m.type,
                timestamp: (m.timestamp || 0) * 1000,
                ack: typeof m.ack === 'number' ? m.ack : null,
                // Para dibujar el archivo como en WhatsApp (duración del audio, nombre del documento).
                hasMedia: !!m.hasMedia,
                seconds: Number(m.duration ?? m._data?.duration) || null,
                name: m._data?.filename || null,
            })),
        };
    }

    /** Texto del mensaje; lo que no es texto (foto, audio, etc.) se muestra como una etiqueta, sin descargarlo. */
    _preview(m) {
        if (m.body && m.type === 'chat') return String(m.body).slice(0, 4000);
        const names = {
            image: 'Imagen', video: 'Video', audio: 'Audio', ptt: 'Nota de voz', document: 'Documento', sticker: 'Sticker', location: 'Ubicación', vcard: 'Contacto',
            // Avisos del propio WhatsApp (no son mensajes de nadie).
            call_log: 'Llamada', revoked: 'Mensaje eliminado', e2e_notification: 'Aviso de seguridad', notification_template: 'Aviso de WhatsApp', gp2: 'Aviso del grupo',
            interactive: 'Mensaje con botones', poll_creation: 'Encuesta',
        };
        const label = names[m.type] || (m.type === 'chat' ? '' : 'Mensaje');
        return m.body && m.type !== 'chat' ? `[${label}] ${String(m.body).slice(0, 500)}` : label ? `[${label}]` : '';
    }

    /** Un mensaje, a un chat YA abierto (sirve para grupos y para contactos, con su id tal cual). Solo soporte. */
    async sendToChat(chatId, message) {
        this._assertReady();
        const result = await this.client.sendMessage(chatId, message, { sendSeen: false });
        if (result === null) throw new Error('No se pudo abrir esa conversación');
        return { success: true, messageId: result?.id?._serialized ?? null };
    }

    async sendImageToChat(chatId, caption, base64Data, filename, mimetype) {
        this._assertReady();
        const media = new MessageMedia(mimetype || 'image/png', base64Data, filename || 'imagen.png');
        const result = await this.client.sendMessage(chatId, media, { caption: caption || '', sendSeen: false });
        if (result === null) throw new Error('No se pudo abrir esa conversación');
        return { success: true, messageId: result?.id?._serialized ?? null };
    }

    /**
     * Nota de voz para el bot de pedidos: rápido y sin respaldos lentos. Si no se puede, regresa null (el cliente recibe
     * «no pude escucharlo» en vez de quedarse sin respuesta).
     */
    async downloadVoice(msg) {
        this._assertReady();
        const t0 = Date.now();
        const r = await downloadMediaFromStore(this.client, msg.id._serialized, { timeoutMs: 30000, stepMs: 8000 }).catch((e) => ({ error: 'fallo', detail: e.message }));
        if (r.data) { console.log(`[chatbot] audio bajado (${r.via || '?'}) en ${Date.now() - t0} ms`); return { mimetype: r.mime || 'audio/ogg', base64: r.data, seconds: r.seconds ?? null }; }
        console.warn(`[chatbot] audio: descarga directa falló en ${Date.now() - t0} ms: ${r.error}${r.detail ? ` (${r.detail})` : ''}`);
        // Respaldo: la librería, con el mismo mensaje que llegó (sin buscar en el historial).
        try {
            const media = await Promise.race([msg.downloadMedia(), new Promise((_, rej) => setTimeout(() => rej(new Error('tardó más de 15 s')), 15000))]);
            if (media?.data) { console.log(`[chatbot] audio bajado (librería) en ${Date.now() - t0} ms`); return { mimetype: media.mimetype || 'audio/ogg', base64: media.data, seconds: null }; }
            console.warn('[chatbot] audio: la librería no devolvió archivo');
        } catch (e) {
            console.warn(`[chatbot] audio: la librería también falló: ${e.message}`);
        }
        return null;
    }

    /** Descarga el archivo de un mensaje (foto, nota de voz, video, documento...) para mostrarlo en el panel de soporte. Nunca se guarda en disco. */
    async downloadMedia(chatId, messageId) {
        this._assertReady();
        // 1) Directo del módulo interno de WhatsApp Web, por id: no depende de cuántos mensajes se hayan
        //    cargado y no se rompe cuando la librería queda atrás de WhatsApp (ver wa-media.js).
        const r = await downloadMediaFromStore(this.client, messageId);
        if (r.data) return { mimetype: r.mime || 'application/octet-stream', base64: r.data, filename: r.filename || null, seconds: r.seconds ?? null };
        console.warn(`[media] ${this.sessionKey}: ${r.error}${r.detail ? ` (${r.detail})` : ''}`);
        if (r.error === 'muy_grande' || r.error === 'expirado') throw new Error(MEDIA_ERRORS[r.error]);

        // 2) Respaldo: la librería, buscando el mensaje entre los últimos 300 de la conversación.
        try {
            const chat = await this.client.getChatById(chatId);
            const msgs = await chat.fetchMessages({ limit: 300 });
            const msg = msgs.find((m) => m.id._serialized === messageId);
            if (msg?.hasMedia) {
                const media = await msg.downloadMedia();
                if (media?.data) {
                    if (media.data.length * 0.75 > MAX_MEDIA_BYTES) throw new Error(MEDIA_ERRORS.muy_grande);
                    return { mimetype: media.mimetype, base64: media.data, filename: media.filename || null, seconds: null };
                }
            }
        } catch (e) {
            if (e.message === MEDIA_ERRORS.muy_grande) throw e;
            console.warn(`[media] ${this.sessionKey}: la librería tampoco pudo: ${e.message}`);
        }
        throw new Error(MEDIA_ERRORS[r.error] || MEDIA_ERRORS.fallo);
    }

    /**
     * Foto de perfil de una conversación (contacto o grupo), para el panel de soporte. Devuelve la imagen en base64 o { none: true }
     * si no tiene o la oculta por privacidad. Nunca se guarda en disco; solo se recuerda la dirección una hora (en memoria) para no
     * preguntarle a WhatsApp cada vez que se abre la lista.
     */
    async profilePic(chatId) {
        this._assertReady();
        if (!this._pics) this._pics = new Map();
        const now = Date.now();
        let hit = this._pics.get(chatId);
        if (!hit || now - hit.at > 3600_000) {
            let url = null;
            try {
                url = (await withTimeout(this.client.getProfilePicUrl(chatId), 12000, 'foto de perfil')) || null;
            } catch (e) {
                console.warn(`[foto] ${this.sessionKey}: ${e.message}`);
            }
            // Solo direcciones de WhatsApp: lo que venga de la página no se descarga si apunta a otro lado.
            if (url && !/^https:\/\/[a-z0-9.-]+\.whatsapp\.net\//i.test(url)) url = null;
            hit = { at: now, url };
            this._pics.set(chatId, hit);
            if (this._pics.size > 2000) this._pics.delete(this._pics.keys().next().value);
        }
        if (!hit.url) return { none: true };
        const r = await fetch(hit.url, { signal: AbortSignal.timeout(12000) });
        if (!r.ok) {
            this._pics.delete(chatId); // la dirección venció: se vuelve a pedir la próxima vez
            return { none: true };
        }
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 3_000_000) return { none: true };
        const mimetype = /^image\/(jpeg|png|webp)$/.test(r.headers.get('content-type') || '') ? r.headers.get('content-type') : 'image/jpeg';
        return { mimetype, base64: buf.toString('base64') };
    }

    /** Borra un mensaje. Por defecto solo de este lado (no afecta lo que ve el cliente); `everyone` lo retira también del otro lado. */
    async deleteMessage(chatId, messageId, everyone = false) {
        this._assertReady();
        const chat = await this.client.getChatById(chatId);
        const msgs = await chat.fetchMessages({ limit: 100 });
        const msg = msgs.find((m) => m.id._serialized === messageId);
        if (!msg) throw new Error('Ese mensaje ya no está (puede que WhatsApp ya lo haya quitado de la vista reciente)');
        await msg.delete(!!everyone);
        return { success: true };
    }

    _assertReady() {
        if (!this.isConnected || !this.client) {
            throw new Error(`Session ${this.sessionKey} not connected`);
        }
    }

    /**
     * Teléfono -> id de chat. La app manda dígitos con lada de país
     * (525512345678); esto solo normaliza lo que haga falta.
     * DEFAULT_COUNTRY_CODE (por defecto 52) se antepone a números de 10 dígitos.
     */
    _formatPhone(phone) {
        const cc = String(process.env.DEFAULT_COUNTRY_CODE || '52').replace(/\D/g, '');
        let digits = String(phone).replace(/\D/g, '');
        if (digits.startsWith('0')) digits = digits.substring(1);
        if (digits.length === 10 && !digits.startsWith(cc)) digits = cc + digits;
        // México: 52-1-xxx (13 dígitos) -> 52-xxx
        if (cc === '52' && digits.startsWith('521') && digits.length === 13) digits = '52' + digits.substring(3);
        return digits + '@c.us';
    }
}

export default WhatsAppSession;
