// Diario de eventos de las sesiones de WhatsApp (listo, desconexión y su motivo, reconexiones, limpiezas...).
//
// Por qué existe: los logs de Docker se pierden cada vez que se recrea el contenedor (cada despliegue), y justo ahí
// se pierde la pista de POR QUÉ se cayó una sesión (p. ej. un LOGOUT de WhatsApp). Este diario vive en el volumen de
// datos y sobrevive a los despliegues. Solo guarda la clave de la sesión y el motivo: nunca teléfonos ni mensajes.
import fs from 'fs';
import path from 'path';

export const EVENTS_MAX_BYTES = 512 * 1024; // al pasar de aquí se rota (queda 1 copia anterior)

function dataPath() {
    return process.env.WWEBJS_DATA_PATH || path.resolve(process.cwd(), '.wwebjs_auth');
}
export const eventsFile = () => path.join(dataPath(), '..', 'bot-events.log');

/** «2026-11-25 17:11:03 [t_barberia_jimenez] ready» (hora del servidor, TZ de la barbería). */
export function formatEvent(sessionKey, event, detail, now = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const d = detail ? ` ${String(detail).replace(/\s+/g, ' ').slice(0, 300)}` : '';
    return `${ts} [${sessionKey || '-'}] ${event}${d}\n`;
}

export function logEvent(sessionKey, event, detail) {
    try {
        const file = eventsFile();
        fs.mkdirSync(path.dirname(file), { recursive: true });
        try {
            if (fs.statSync(file).size > EVENTS_MAX_BYTES) fs.renameSync(file, `${file}.1`);
        } catch { /* aún no existe */ }
        fs.appendFileSync(file, formatEvent(sessionKey, event, detail));
    } catch {
        /* el diario nunca debe tumbar una sesión */
    }
}

/** Las últimas líneas del diario (para diagnosticar sin entrar al servidor). */
export function readEvents(lines = 200) {
    const file = eventsFile();
    let text = '';
    try { text += fs.readFileSync(`${file}.1`, 'utf8'); } catch { /* sin copia anterior */ }
    try { text += fs.readFileSync(file, 'utf8'); } catch { /* sin diario todavía */ }
    return text.split('\n').filter(Boolean).slice(-Math.max(1, Math.min(2000, lines)));
}
