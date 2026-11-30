// Ciclo de vida del perfil de Chromium (carpeta de LocalAuth) de cada sesión de WhatsApp.
//
// Un perfil NUEVO nace «pendiente»: lleva un marcador `.pending-qr` hasta que WhatsApp confirma la
// vinculación (evento `authenticated`). Un perfil pendiente nunca estuvo vinculado, así que no hay
// nada que perder en él: se borra si arrancar falla, si se acaba el tiempo del QR y no se restaura
// al reiniciar el bot. Un perfil sin marcador es uno ya vinculado (o de antes de este cambio) y NO
// se borra nunca solo.
import fs from 'fs';
import path from 'path';

const PENDING = '.pending-qr';

/** Ventana en la que se sigue renovando el QR antes de parar (env WA_QR_WINDOW_MS). */
export const QR_WINDOW_MS = Number(process.env.WA_QR_WINDOW_MS || 10 * 60 * 1000);

export function profileDir(dataPath, clientId) {
    return path.join(dataPath, `session-${clientId}`);
}

export function markPending(dir) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, PENDING), new Date().toISOString());
}

export function clearPending(dir) {
    try {
        fs.unlinkSync(path.join(dir, PENDING));
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
    }
}

export function isPending(dir) {
    return fs.existsSync(path.join(dir, PENDING));
}

export function wipeProfile(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
}

/** ¿Ya pasó la ventana de QR? `startedAt` es la hora del primer QR (null = aún no hubo). */
export function qrWindowExpired(startedAt, now = Date.now(), windowMs = QR_WINDOW_MS) {
    return startedAt != null && now - startedAt >= windowMs;
}

// ── Espacio en disco ────────────────────────────────────────────────────────
// Un perfil de Chromium pesa unos 400 MB, y casi todo son cachés que se regeneran solas (en producción: 162 MB de
// «Cache», 118 MB de «Code Cache», 102 MB de «Service Worker» frente a 38 MB de la sesión real). Se borran SOLO los
// cachés puramente desechables, con el navegador cerrado. La sesión (IndexedDB, Local Storage, cookies) no se toca.
export const DISPOSABLE_CACHES = [
    'Default/Cache',
    'Default/Code Cache',
    'Default/GPUCache',
    'Default/DawnWebGPUCache',
    'Default/DawnGraphiteCache',
    'GrShaderCache',
    'ShaderCache',
    'GraphiteDawnCache',
    'component_crx_cache',
    'WasmTtsEngine',
];

/** Tamaño en bytes de una carpeta (0 si no existe). */
export function dirSize(dir) {
    let total = 0;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
    for (const e of entries) {
        const p = path.join(dir, e.name);
        try {
            if (e.isDirectory()) total += dirSize(p);
            else if (e.isFile()) total += fs.statSync(p).size;
        } catch { /* se borró mientras se contaba */ }
    }
    return total;
}

/** Borra los cachés desechables de un perfil que NO está abierto. Devuelve los bytes liberados. */
export function pruneCaches(dir) {
    let freed = 0;
    for (const rel of DISPOSABLE_CACHES) {
        const p = path.join(dir, ...rel.split('/'));
        try {
            if (!fs.existsSync(p)) continue;
            freed += dirSize(p);
            fs.rmSync(p, { recursive: true, force: true });
        } catch { /* un caché que no se pudo borrar no impide arrancar */ }
    }
    return freed;
}

/** Los perfiles que hay en disco: { key, bytes, pending, mtimeMs }. */
export function listProfiles(dataPath, { withSize = true } = {}) {
    let names = [];
    try {
        names = fs.readdirSync(dataPath, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith('session-')).map((e) => e.name);
    } catch { return []; }
    return names.map((name) => {
        const dir = path.join(dataPath, name);
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(dir).mtimeMs; } catch { /* ya no está */ }
        return { key: name.slice('session-'.length), bytes: withSize ? dirSize(dir) : null, pending: isPending(dir), mtimeMs };
    });
}

/** ¿Un perfil sin vincular lleva demasiado sin usarse? (su marca `.pending-qr` es de cuando se creó). */
export function pendingIsStale(dir, now = Date.now(), maxAgeMs = 2 * 60 * 60 * 1000) {
    try {
        return isPending(dir) && now - fs.statSync(path.join(dir, '.pending-qr')).mtimeMs > maxAgeMs;
    } catch { return false; }
}
