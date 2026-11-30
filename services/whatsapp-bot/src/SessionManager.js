import path from 'path';
import fs from 'fs';
import WhatsAppSession from './WhatsAppSession.js';
import { logEvent } from './events.js';
import { PENDING_MAX_AGE_MS, PROBE_EVERY_MS, PROBE_FAILS_TO_RECONNECT, backoffDelay, shouldReconnect } from './supervisor.js';
import { listProfiles, pendingIsStale, wipeProfile } from './profile.js';

/** "event:abc-123" -> "event_abc_123" (igual que LocalAuth nombra la carpeta). */
export function sanitizeSessionKey(sessionKey) {
    return String(sessionKey).replace(/[^a-zA-Z0-9]/g, '_');
}

class SessionManager {
    constructor() {
        this.sessions = new Map();      // sessionKey -> WhatsAppSession
        this._initPromises = new Map(); // sessionKey -> Promise (candado por sesión)
        this._lastErrors = new Map();   // sessionKey -> último error
        this._reconnect = new Map();    // sessionKey -> { attempt, timer }: reconexiones programadas (supervisor)
        this._probeFails = new Map();   // sessionKey -> fallas seguidas de la sonda de salud
        this._probeTimer = null;
        this.closing = false;           // el bot se está apagando: no reconectar nada
    }

    /** ¿Arrancar esta sesión pasaría el tope de Chromium abiertos? Una ya existente nunca cuenta. */
    atCapacity(sessionKey) {
        return !this.sessions.has(sessionKey) && this.sessions.size >= Number(process.env.MAX_SESSIONS || 8);
    }

    /**
     * Arranca una sesión o devuelve la existente. Si ya hay un arranque en
     * curso, N peticiones simultáneas reciben la misma instancia.
     */
    async startSession(sessionKey, opts = {}) {
        if (this.sessions.has(sessionKey)) {
            const existing = this.sessions.get(sessionKey);
            if (existing.isConnected) {
                console.log(`Session ${sessionKey} already connected, reusing.`);
                return existing;
            }
            if (existing.initializing && this._initPromises.has(sessionKey)) {
                console.log(`Session ${sessionKey} still initializing, waiting...`);
                return this._initPromises.get(sessionKey);
            }
            if (!existing.initializing) console.log(`Session ${sessionKey} is dead, will restart...`);
        }

        if (this._initPromises.has(sessionKey)) {
            console.log(`Session ${sessionKey} already initializing, waiting for existing init...`);
            return this._initPromises.get(sessionKey);
        }

        // Cada sesión es un Chromium (unos 300-400 MB): sin tope, unas cuantas barberías nuevas podrían
        // dejar sin memoria al servidor. Una sesión que ya existe (reiniciarla) nunca cuenta contra el tope.
        const MAX = Number(process.env.MAX_SESSIONS || 8);
        if (!this.sessions.has(sessionKey) && this.sessions.size >= MAX) {
            const err = new Error(`session_limit: el servidor ya tiene ${MAX} sesiones de WhatsApp`);
            err.code = 'session_limit';
            throw err;
        }

        const initPromise = this._doStartSession(sessionKey, opts);
        this._initPromises.set(sessionKey, initPromise);
        try {
            return await initPromise;
        } finally {
            this._initPromises.delete(sessionKey);
        }
    }

    async _doStartSession(sessionKey, opts = {}) {
        // El número para vincular con código sobrevive a un reinicio de la sesión (p. ej. al reintentar con otra versión de WhatsApp Web).
        const pairPhone = opts.pairPhone || this.sessions.get(sessionKey)?.pairPhone || null;
        if (this.sessions.has(sessionKey)) {
            const existing = this.sessions.get(sessionKey);
            if (!existing.isConnected) {
                console.log(`Destroying stale session for ${sessionKey} before recreating...`);
                existing.removeAllListeners(); // sus eventos tardíos no deben programar reconexiones de la sesión nueva
                await existing.destroy();
                await new Promise(resolve => setTimeout(resolve, 1500));
            }
        }

        this._lastErrors.delete(sessionKey);

        const session = new WhatsAppSession(sessionKey);
        if (pairPhone) session.setPairPhone(pairPhone);
        this.sessions.set(sessionKey, session);

        session.on('qr', () => console.log(`QR generated for session ${sessionKey}`));
        session.on('ready', () => {
            console.log(`Session ready for ${sessionKey}`);
            // Volvió: la cuenta de reintentos empieza de cero y la sonda de salud también.
            const r = this._reconnect.get(sessionKey);
            if (r) logEvent(sessionKey, 'reconectada', `tras ${r.attempt} intento(s)`);
            this._cancelReconnect(sessionKey);
            this._probeFails.delete(sessionKey);
        });
        // Si sale un QR es que WhatsApp ya no reconoce la sesión guardada: reconectar no sirve, hace falta escanear.
        session.on('qr', () => this._cancelReconnect(sessionKey));
        session.on('code', () => this._cancelReconnect(sessionKey)); // esperando que escriban el código: tampoco se «reconecta»
        // Reconocida por WhatsApp pero sin terminar de abrir (ver READY_STALL_MS): se levanta de nuevo con la misma sesión guardada.
        session.on('stalled', () => this._scheduleReconnect(sessionKey, 'autenticada pero no abrió', { immediate: true }));
        session.on('disconnected', (reason) => {
            console.log(`Session disconnected for ${sessionKey}: ${reason}`);
            // Cualquier desconexión que no sea un LOGOUT se arregla sola: se vuelve a levantar con la MISMA sesión guardada.
            if (shouldReconnect(session, reason)) this._scheduleReconnect(sessionKey, `desconexión: ${reason}`);
        });
        // Falló abrir WhatsApp Web con todas las versiones: si la sesión ya estaba vinculada, se sigue intentando (con espera creciente).
        session.on('open_failed', ({ linked }) => {
            if (linked && shouldReconnect(session, 'open_failed')) this._scheduleReconnect(sessionKey, 'no abrió WhatsApp Web');
        });

        // Si arrancar falló por una versión de WhatsApp Web que rompe la librería, se reintenta solo con otra.
        session.on('retry_version', async () => {
            await new Promise(resolve => setTimeout(resolve, 3000));
            try {
                await this.startSession(sessionKey);
            } catch (err) {
                console.error(`Reintento con otra versión falló para ${sessionKey}:`, err.message);
            }
        });

        // Si se acaba la ventana del QR NO se reinicia solo: la sesión queda parada (sin QR, con su aviso)
        // hasta que el dueño pulse «Generar QR nuevo». Antes se reiniciaba en bucle sin que nadie mirara.
        session.on('qr_expired', () => console.log(`QR de ${sessionKey} caducado; espera a que el dueño pida uno nuevo.`));

        try {
            await session.initialize();
        } catch (err) {
            console.error(`Session init failed for ${sessionKey}:`, err.message);
            this._lastErrors.set(sessionKey, err.message);
            try {
                session.removeAllListeners();
                await session.destroy().catch(() => {});
            } catch { /* noop */ }
            this.sessions.delete(sessionKey);
        }
        return session;
    }

    getSession(sessionKey) {
        return this.sessions.get(sessionKey) || null;
    }

    async remove(sessionKey) {
        this._cancelReconnect(sessionKey);
        const session = this.sessions.get(sessionKey);
        if (!session) return false;
        await session.destroy();
        this.sessions.delete(sessionKey);
        return true;
    }

    /** Cierra el navegador pero CONSERVA LocalAuth: reanudar no pide QR. */
    async pauseSession(sessionKey) {
        this._cancelReconnect(sessionKey); // pausada a propósito: el supervisor no debe revivirla
        const session = this.sessions.get(sessionKey);
        if (!session) return false;
        console.log(`Pausing session ${sessionKey} (browser close, auth preserved)`);
        await session.destroy();
        this.sessions.delete(sessionKey);
        return true;
    }

    async resumeSession(sessionKey) {
        return this.startSession(sessionKey);
    }

    /** Cierre real: desvincula el dispositivo y borra las credenciales locales. */
    async logoutSession(sessionKey) {
        this._cancelReconnect(sessionKey);
        const session = this.sessions.get(sessionKey);
        if (session) {
            console.log(`logoutSession called for ${sessionKey}`);
            await session.logout();
            this.sessions.delete(sessionKey);
        }

        // Por si quedó la carpeta de LocalAuth.
        try {
            const dataPath = process.env.WWEBJS_DATA_PATH
                ? process.env.WWEBJS_DATA_PATH
                : path.resolve(process.cwd(), '.wwebjs_auth');
            const sessionDir = path.join(dataPath, `session-${sanitizeSessionKey(sessionKey)}`);
            if (fs.existsSync(sessionDir)) {
                fs.rmSync(sessionDir, { recursive: true, force: true });
                console.log(`Removed LocalAuth dir for ${sessionKey}`);
            }
        } catch (err) {
            console.warn(`Could not remove LocalAuth dir for ${sessionKey}: ${err.message}`);
        }

        console.log(`logoutSession complete for ${sessionKey}`);
        logEvent(sessionKey, 'sesion-cerrada-y-borrada', 'a petición del panel');
        return true;
    }

    async destroyAll() {
        this.closing = true;
        clearInterval(this._probeTimer);
        for (const key of [...this._reconnect.keys()]) this._cancelReconnect(key);
        console.log(`Destroying all ${this.sessions.size} session(s)...`);
        const promises = [];
        for (const [id, session] of this.sessions) {
            console.log(`  Destroying session ${id}...`);
            promises.push(session.destroy().catch(err => console.error(`  Error destroying session ${id}:`, err.message)));
        }
        await Promise.allSettled(promises);
        this.sessions.clear();
        this._initPromises.clear();
        console.log('All sessions destroyed.');
    }

    // ── Supervisor: mantener viva cada sesión vinculada ─────────────────────
    /**
     * Programa volver a levantar una sesión con su MISMA sesión guardada (sin QR). La espera crece en cada intento
     * (5 s, 15 s, 45 s, 2 min, 5 min, 10 min...) para no gastar el servidor si el problema dura. Una reconexión ya
     * programada no se duplica. `immediate`: sin espera (la sonda de salud ya esperó 3 minutos).
     */
    _scheduleReconnect(sessionKey, reason, { immediate = false } = {}) {
        if (this.closing) return;
        const current = this.sessions.get(sessionKey);
        if (current && !shouldReconnect(current, reason)) return;
        const st = this._reconnect.get(sessionKey) || { attempt: 0, timer: null };
        if (st.timer) return; // ya hay una programada
        const delay = immediate ? 0 : backoffDelay(st.attempt);
        const attempt = st.attempt + 1;
        st.attempt = attempt;
        this._reconnect.set(sessionKey, st);
        console.log(`[supervisor] ${sessionKey}: ${reason}; reintento ${attempt} en ${Math.round(delay / 1000)} s`);
        logEvent(sessionKey, 'reconexion-programada', `${reason}; intento ${attempt} en ${Math.round(delay / 1000)} s`);
        st.timer = setTimeout(async () => {
            st.timer = null;
            if (this.closing) return;
            const cur = this.sessions.get(sessionKey);
            if (cur?.isConnected) return this._cancelReconnect(sessionKey); // ya volvió sola
            if (cur && !shouldReconnect(cur, reason)) return;
            if (cur?.initializing) {
                // Todavía está abriendo (por ejemplo, probando otra versión): se espera sin gastar un intento.
                st.attempt = Math.max(0, st.attempt - 1);
                return this._scheduleReconnect(sessionKey, 'sigue abriendo');
            }
            logEvent(sessionKey, 'reconectando', `intento ${attempt}`);
            try {
                await this.startSession(sessionKey);
            } catch (err) {
                console.error(`[supervisor] ${sessionKey}: la reconexión falló: ${err.message}`);
            }
            // Si no volvió ni emitió `open_failed` (p. ej. se colgó sin avisar), la red de seguridad lo retoma.
        }, delay);
        st.timer.unref?.();
    }

    _cancelReconnect(sessionKey) {
        const st = this._reconnect.get(sessionKey);
        if (st?.timer) clearTimeout(st.timer);
        this._reconnect.delete(sessionKey);
    }

    /** Arranca la sonda de salud: cada minuto comprueba que las sesiones «conectadas» lo estén de verdad. */
    startSupervisor() {
        if (this._probeTimer) return;
        this._probeTimer = setInterval(() => void this.probeAll().catch((e) => console.warn('[supervisor] sonda:', e.message)), PROBE_EVERY_MS);
        this._probeTimer.unref?.();
    }

    async probeAll() {
        if (this.closing) return;
        for (const [key, session] of [...this.sessions]) {
            if (!session.isConnected) continue;
            const r = await session.probe();
            if (r.ok) {
                this._probeFails.delete(key);
                continue;
            }
            const n = (this._probeFails.get(key) || 0) + 1;
            this._probeFails.set(key, n);
            console.warn(`[supervisor] ${key}: la sonda falló (${r.fatal ? 'fatal' : `${n}/${PROBE_FAILS_TO_RECONNECT}`}): ${r.why}`);
            logEvent(key, 'sonda-fallida', `${n}/${PROBE_FAILS_TO_RECONNECT} ${r.why}`);
            // Un navegador o una página cerrados no se arreglan esperando: se levanta de nuevo ya. Lo demás, tras 3 fallas seguidas.
            if (r.fatal || n >= PROBE_FAILS_TO_RECONNECT) {
                this._probeFails.delete(key);
                session.isConnected = false; // ya no se le mandan mensajes: quedan en cola hasta que vuelva
                this._scheduleReconnect(key, `sonda de salud: ${r.why}`, { immediate: true });
            }
        }
    }

    /**
     * Red de seguridad: una sesión que estuvo lista, no está conectada, no abre y nadie programó reconectarla (un evento perdido)
     * se vuelve a levantar. Las que WhatsApp cerró (LOGOUT), las de QR caducado y las que esperan un QR nunca.
     */
    safetyNet() {
        for (const [key, s] of this.sessions) {
            if (s.isConnected || s.initializing || s.lastQr || !s.lastReadyAt) continue;
            if (!shouldReconnect(s, 'safety')) continue;
            if (this._reconnect.get(key)?.timer) continue;
            this._scheduleReconnect(key, 'red de seguridad: lleva tiempo caída', { immediate: true });
        }
    }

    // ── Disco ────────────────────────────────────────────────────────────────
    _dataPath() {
        return process.env.WWEBJS_DATA_PATH ? process.env.WWEBJS_DATA_PATH : path.resolve(process.cwd(), '.wwebjs_auth');
    }

    /** Lo que hay en disco y lo que está corriendo, para que el panel decida qué sesiones sobran. */
    listDisk() {
        return listProfiles(this._dataPath()).map((p) => {
            const s = this.sessions.get(p.key);
            return { ...p, running: !!s, connected: !!s?.isConnected };
        });
    }

    /**
     * Borra los perfiles SIN VINCULAR que llevan horas sin usarse y no están abiertos (alguien pulsó «Conectar», no
     * escaneó y se fue). Nunca toca uno vinculado ni uno en marcha.
     */
    gcPending() {
        const removed = [];
        for (const p of listProfiles(this._dataPath(), { withSize: false })) {
            if (this.sessions.has(p.key)) continue;
            const dir = path.join(this._dataPath(), `session-${p.key}`);
            if (!pendingIsStale(dir, Date.now(), PENDING_MAX_AGE_MS)) continue;
            try {
                wipeProfile(dir);
                removed.push(p.key);
                console.log(`[gc] perfil sin vincular borrado: ${p.key}`);
                logEvent(p.key, 'perfil-sin-vincular-borrado', 'llevaba horas sin usarse');
            } catch (e) {
                console.warn(`[gc] no pude borrar ${p.key}: ${e.message}`);
            }
        }
        return removed;
    }

    getAllSessions() {
        const result = [];
        for (const [sessionKey, session] of this.sessions) {
            result.push({
                sessionKey,
                isConnected: session.isConnected,
                initializing: session.initializing,
                hasQr: !!session.lastQr,
                phoneNumber: session.phoneNumber,
                lastReadyAt: session.lastReadyAt || null,
                loggedOut: !!session.loggedOut,
                lastError: session.lastError || this._lastErrors.get(sessionKey) || null,
            });
        }
        return result;
    }
}

export default SessionManager;
