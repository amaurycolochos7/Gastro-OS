// Notas de voz del cliente → texto. Usa el mismo servicio Whisper del dictado del POS (WHISPER_URL / WHISPER_TOKEN).
// El audio solo viaja en memoria: no se guarda en ningún lado.

const TIMEOUT_MS = 25_000
const MAX_BYTES = 2 * 1024 * 1024
/** Whisper inventa estas frases cuando solo hay silencio o ruido. */
const HALLUCINATIONS = [/amara\.org/i, /subt[ií]tulos? (realizados|por|de)/i, /gracias por (ver|mirar|su atenci[oó]n)/i, /suscr[ií]bete/i, /^\W*(m[uú]sica|aplausos|\.+)\W*$/i]

export type Transcription = { ok: true; text: string } | { ok: false; reason: 'sin_servicio' | 'vacio' | 'error' | 'muy_grande' }

const extFor = (mime: string) => (/ogg|opus/i.test(mime) ? 'ogg' : /mp4|m4a|aac/i.test(mime) ? 'm4a' : /mpeg|mp3/i.test(mime) ? 'mp3' : /webm/i.test(mime) ? 'webm' : /wav/i.test(mime) ? 'wav' : 'ogg')

const clean = (raw: unknown): string => {
    let text = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 1800) : ''
    // Esas frases solo son inventadas cuando son TODO lo que salió (silencio o ruido); dentro de un mensaje largo son palabras normales.
    if (text.length < 80 && HALLUCINATIONS.some(re => re.test(text))) text = ''
    return text
}

/** OpenAI: 1–2 s por nota de voz y mejor puntuación. */
async function viaOpenAi(bytes: Buffer, mimetype: string, prompt: string): Promise<Transcription | null> {
    const key = process.env.OPENAI_API_KEY?.trim()
    if (!key) return null
    const fd = new FormData()
    fd.set('file', new Blob([new Uint8Array(bytes)], { type: mimetype || 'audio/ogg' }), `nota.${extFor(mimetype)}`)
    fd.set('model', process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || 'gpt-4o-mini-transcribe')
    fd.set('language', 'es')
    fd.set('response_format', 'json')
    fd.set('prompt', prompt)
    try {
        const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
            method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(15_000), cache: 'no-store',
        })
        if (!res.ok) return null
        const text = clean(((await res.json()) as { text?: unknown }).text)
        return text ? { ok: true, text } : { ok: false, reason: 'vacio' }
    } catch {
        return null
    }
}

/** Respaldo: el Whisper del servidor (más lento, ~5 s). */
async function viaWhisper(bytes: Buffer, mimetype: string, prompt: string): Promise<Transcription> {
    const base = process.env.WHISPER_URL?.trim()
    const token = process.env.WHISPER_TOKEN?.trim()
    if (!base || !token) return { ok: false, reason: 'sin_servicio' }
    const fd = new FormData()
    fd.set('audio', new Blob([new Uint8Array(bytes)], { type: mimetype || 'audio/ogg' }), `nota.${extFor(mimetype)}`)
    fd.set('prompt', prompt)
    fd.set('language', 'es')
    try {
        const res = await fetch(new URL('/transcribe', base).toString(), {
            method: 'POST', headers: { 'x-token': token }, body: fd, signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store',
        })
        if (res.status === 413) return { ok: false, reason: 'muy_grande' }
        if (!res.ok) return { ok: false, reason: 'error' }
        const text = clean(((await res.json()) as { text?: unknown }).text)
        return text ? { ok: true, text } : { ok: false, reason: 'vacio' }
    } catch {
        return { ok: false, reason: 'error' }
    }
}

/** @param vocabulary nombres del menú: ayudan a que se escriba bien «Gansito», «a la francesa», etc. */
export async function transcribeAudio(base64: string, mimetype: string, vocabulary: string[] = []): Promise<Transcription> {
    const bytes = Buffer.from(base64, 'base64')
    if (bytes.length < 64) return { ok: false, reason: 'vacio' }
    if (bytes.length > MAX_BYTES) return { ok: false, reason: 'muy_grande' }

    let prompt = 'Mensaje de un cliente a un negocio de comida en México: pedido, a domicilio, para recoger, paga con, buenas noches.'
    for (const w of vocabulary) { if (prompt.length + w.length + 2 > 600) break; prompt += ` ${w},` }

    // Si OpenAI contesta (aunque sea «no se oyó nada») ese es el resultado; solo si no está disponible se usa el Whisper del servidor.
    return (await viaOpenAi(bytes, mimetype, prompt)) ?? (await viaWhisper(bytes, mimetype, prompt))
}
