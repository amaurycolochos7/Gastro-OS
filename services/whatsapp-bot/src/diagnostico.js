// Piezas de diagnóstico de las sesiones: id de arranque, generación de cliente por sesión y comprobaciones del almacenamiento.
// Solo metadatos (conteos y tamaños): NUNCA se lee el contenido del perfil.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/** Identifica cada arranque del proceso: permite saber qué instancia escribió cada línea del diario. */
export const BOOT_ID = crypto.randomBytes(3).toString('hex');

const generations = new Map(); // clave de sesión -> última generación creada
let counter = 0;
export function nextGeneration(key) {
    counter += 1;
    generations.set(key, counter);
    return counter;
}
export const currentGeneration = (key) => generations.get(key);

/** ¿El almacenamiento donde viven los perfiles existe y se puede escribir? (volumen ausente ≠ sesión desvinculada) */
export function storageAvailable(dataPath) {
    try {
        fs.accessSync(dataPath, fs.constants.W_OK);
        return true;
    } catch {
        return false;
    }
}

/** Archivos y tamaño aproximado de un perfil, sin abrir ninguno. */
export function snapshotProfile(dir) {
    const out = { exists: false, files: 0, kb: 0, pending: false };
    try {
        if (!dir || !fs.existsSync(dir)) return out;
        out.exists = true;
        out.pending = fs.existsSync(path.join(dir, '.pending-qr'));
        const walk = (d) => {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                const p = path.join(d, e.name);
                if (e.isDirectory()) walk(p);
                else if (e.isFile()) {
                    out.files += 1;
                    try { out.kb += fs.statSync(p).size / 1024; } catch { /* ya no está */ }
                }
            }
        };
        walk(dir);
        out.kb = Math.round(out.kb);
    } catch { /* metadatos opcionales */ }
    return out;
}

/**
 * Marca del volumen: un archivo `.volume-id` junto a los perfiles. Si al arrancar NO existe pero sí hay perfiles, es un
 * volumen anterior a esta marca (se crea); si no existe y no hay perfiles, el volumen es nuevo o está vacío (se avisa).
 */
export function volumeMarker(dataDir) {
    const file = path.join(dataDir, '.volume-id');
    try {
        if (fs.existsSync(file)) return { estado: 'conocido', id: fs.readFileSync(file, 'utf8').trim() };
        const auth = path.join(dataDir, 'wwebjs_auth');
        const hay = fs.existsSync(auth) && fs.readdirSync(auth).some((n) => n.startsWith('session-'));
        const id = crypto.randomBytes(4).toString('hex');
        fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(file, id);
        return { estado: hay ? 'marca-creada-con-perfiles' : 'volumen-nuevo-o-vacio', id };
    } catch (e) {
        return { estado: 'no-disponible', id: '', error: e.message };
    }
}
