// Reglas (puras, fáciles de probar) para mantener viva una sesión de WhatsApp ya vinculada.
//
// Una sesión vinculada NO debe pedir QR otra vez por un tropiezo: si el navegador se cae, la página se cuelga o WhatsApp Web
// tarda en abrir, se vuelve a levantar sola con la MISMA sesión guardada, esperando cada vez un poco más (para no gastar
// el servidor si el problema dura). Solo el LOGOUT (WhatsApp desvinculó el aparato) exige escanear de nuevo.

/** Espera antes de cada intento de reconexión (el último se repite para siempre). */
export const RECONNECT_DELAYS_MS = [5_000, 15_000, 45_000, 120_000, 300_000, 600_000];
export const backoffDelay = (attempt) => RECONNECT_DELAYS_MS[Math.max(0, Math.min(attempt, RECONNECT_DELAYS_MS.length - 1))];

/** Cada cuánto se comprueba que una sesión «conectada» de verdad lo está, y cuántas fallas seguidas hacen falta para actuar. */
export const PROBE_EVERY_MS = 30_000;
export const PROBE_FAILS_TO_RECONNECT = 3;

/**
 * Una sesión que WhatsApp ya reconoció («authenticated») pero que no termina de abrir («ready») en este tiempo está atascada:
 * se vuelve a levantar con la misma sesión guardada. Visto el 29-nov con Timothy tras reiniciar el bot: se quedaba así horas, y
 * volver a arrancarla la conectaba en 20 s.
 */
export const READY_STALL_MS = 4 * 60 * 1000;

/** Un perfil sin vincular que lleva más de esto sin usarse se borra. */
export const PENDING_MAX_AGE_MS = 2 * 60 * 60 * 1000;

/** Motivos de desconexión que NO se arreglan reconectando (o que ya tienen su propio manejo). */
const NO_RECONNECT_REASONS = new Set(['LOGOUT', 'Max qrcode retries reached']);

/**
 * ¿Hay que volver a levantar esta sesión tras una desconexión?
 * @param {{ loggedOut?: boolean, _qrExpired?: boolean }} session
 */
export function shouldReconnect(session, reason) {
    if (!session) return false;
    if (session.loggedOut || session._qrExpired) return false;
    if (NO_RECONNECT_REASONS.has(String(reason))) return false;
    return true;
}

/** El estado que reporta WhatsApp Web cuando todo va bien. */
export const stateIsHealthy = (state) => state === 'CONNECTED';
