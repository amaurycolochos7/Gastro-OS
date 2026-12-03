// Archivos de los chats (fotos, stickers, notas de voz, video, documentos) para el panel de soporte.
//
// Portado de MotoPartes (apps/whatsapp-bot/src/wa-media.js). `msg.downloadMedia()` de la librería depende de
// detalles de WhatsApp Web que cambian cada pocos días y, cuando cambian, falla sin avisar. Aquí el archivo se baja
// directo del módulo interno de WhatsApp Web, con varias estrategias, y la librería queda solo como respaldo.
// Nada se guarda en disco: el archivo viaja en memoria hasta el panel.

export const MAX_MEDIA_BYTES = 12 * 1024 * 1024; // tope por archivo
export const MEDIA_TYPES = new Set(['image', 'sticker', 'audio', 'ptt', 'video', 'document']);

function withTimeout(promise, ms, what) {
    let t;
    return Promise.race([
        promise,
        new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} tardó más de ${Math.round(ms / 1000)} s`)), ms); }),
    ]).finally(() => clearTimeout(t));
}

/** Lo que el dueño del panel debe leer cuando un archivo no se puede bajar (nunca el detalle técnico). */
export const MEDIA_ERRORS = {
    sin_mensaje: 'WhatsApp ya no tiene ese mensaje a la mano.',
    muy_grande: 'El archivo es demasiado grande para verlo aquí (máximo 12 MB).',
    expirado: 'WhatsApp ya no conserva este archivo (es antiguo o expiró).',
    no_disponible: 'WhatsApp no pudo entregar este archivo.',
    sin_pagina: 'El WhatsApp de este negocio no está listo ahora.',
    sin_id: 'Mensaje no válido.',
    fallo: 'No se pudo descargar el archivo.',
};

/**
 * Baja y desencripta el archivo de un mensaje. `serializedId` es el id completo ("true_5215512345678@c.us_3EB0…"),
 * el mismo que el panel recibe en la lista de mensajes.
 * @returns {{ data?: string, mime?: string, filename?: string|null, size?: number, seconds?: number|null, error?: string, detail?: string }}
 */
export async function downloadMediaFromStore(client, serializedId, { maxBytes = MAX_MEDIA_BYTES, timeoutMs = 60000, stepMs = 15000 } = {}) {
    if (!serializedId) return { error: 'sin_id' };
    if (!client?.pupPage?.evaluate) return { error: 'sin_pagina' };
    return withTimeout(client.pupPage.evaluate(async (msgId, max, stepMs) => {
        const errors = [];
        const note = (tag, e) => errors.push(tag + ': ' + String((e && e.message) || e).slice(0, 110));
        try {
            const C = window.require('WAWebCollections');
            const msg = C.Msg.get(msgId) || (await C.Msg.getMessagesById([msgId]))?.messages?.[0];
            if (!msg || !msg.mediaData) return { error: 'sin_mensaje' };
            const declared = Number(msg.size || (msg.mediaData && msg.mediaData.size) || 0);
            if (declared && declared > max) return { error: 'muy_grande', size: declared };
            if (msg.mediaData.mediaStage === 'REUPLOADING') return { error: 'expirado' };

            const toBase64 = (bytes) => {
                let bin = '';
                const step = 0x8000;
                for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
                return btoa(bin);
            };
            const done = (bytes, via) => {
                if (bytes.length > max) return { error: 'muy_grande', size: bytes.length };
                return {
                    data: toBase64(bytes), mime: msg.mimetype || null, filename: msg.filename || null, size: bytes.length,
                    seconds: msg.duration ? Number(msg.duration) : null, via,
                };
            };

            // Cada paso tiene su propio tope: si WhatsApp Web deja uno colgado, se pasa al siguiente (antes uno colgado se comía todo el tiempo).
            const lim = (p, ms, tag) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(tag + ' sin respuesta en ' + ms + ' ms')), ms))]);

            // Paso 1: que WhatsApp Web baje y descifre el archivo (llena msg.mediaData.mediaBlob).
            try {
                if (msg.mediaData.mediaStage != 'RESOLVED') await lim(msg.downloadMedia({ downloadEvenIfExpensive: true, rmrReason: 1 }), stepMs, 'downloadMedia');
            } catch (e) { note('downloadMedia', e); }

            // Estrategia B: el blob que ya dejó el propio mensaje.
            try {
                const mb = msg.mediaData.mediaBlob;
                let blob = null;
                if (mb) {
                    if (typeof Blob !== 'undefined' && mb instanceof Blob) blob = mb;
                    else if (typeof mb.forceToBlob === 'function') blob = await mb.forceToBlob();
                    else if (mb._blob && typeof mb._blob.arrayBuffer === 'function') blob = mb._blob;
                    else if (typeof mb.blob === 'function') blob = await mb.blob();
                }
                if (blob && blob.size) return done(new Uint8Array(await blob.arrayBuffer()), 'mediaBlob');
                if (!mb) errors.push('mediaBlob: vacío');
            } catch (e) { note('mediaBlob', e); }

            // Estrategia A: el administrador de descargas de WhatsApp Web.
            const stage = String(msg.mediaData.mediaStage || '');
            if (!(stage.includes('ERROR') || stage === 'FETCHING')) {
                const dm = window.require('WAWebDownloadManager').downloadManager;
                const mockQpl = { addAnnotations() { return this; }, addPoint() { return this; } };
                const base = {
                    directPath: msg.directPath, encFilehash: msg.encFilehash, filehash: msg.filehash,
                    mediaKey: msg.mediaKey, mediaKeyTimestamp: msg.mediaKeyTimestamp, type: msg.type,
                    signal: new AbortController().signal, downloadQpl: mockQpl,
                };
                for (const [tag, extra, fn] of [
                    ['maybeDecrypt+mime', { mimetype: msg.mimetype }, 'downloadAndMaybeDecrypt'],
                    ['maybeDecrypt', {}, 'downloadAndMaybeDecrypt'],
                    ['downloadAndDecrypt', {}, 'downloadAndDecrypt'],
                ]) {
                    try {
                        if (typeof dm[fn] !== 'function') { errors.push(tag + ': no existe'); continue; }
                        const buf = await lim(dm[fn]({ ...base, ...extra }), stepMs, tag);
                        const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
                        if (bytes.length) return done(bytes, tag);
                        errors.push(tag + ': vacío');
                    } catch (e) { note(tag, e); }
                }
            } else errors.push('etapa ' + stage);

            return { error: 'no_disponible', detail: errors.join(' | ').slice(0, 480) };
        } catch (e) {
            return { error: 'fallo', detail: String((e && e.message) || e).slice(0, 200) };
        }
    }, serializedId, maxBytes, stepMs), timeoutMs, 'descarga del archivo');
}
