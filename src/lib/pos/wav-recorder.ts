// Grabación de voz para navegadores SIN MediaRecorder (Safari de iOS 12, p. ej. el iPad mini 2).
// Captura el micrófono con Web Audio (getUserMedia existe en Safari desde iOS 11), junta las
// muestras y arma un WAV de 16 kHz mono en el navegador. Ese WAV se transcribe en el servidor igual
// que el audio de los demás navegadores. 1 s ≈ 32 KB → 58 s caben en el límite de 2 MB.
//
// IMPORTANTE (iOS): el AudioContext se crea SÍNCRONO dentro del toque (createPcmRecorder) y se
// "despierta" después; si se crea tras un await, iOS lo deja mudo.

type AudioCtor = typeof AudioContext

export const PCM_MAX_SECONDS = 58
const TARGET_RATE = 16000

function audioCtor(): AudioCtor | null {
    if (typeof window === 'undefined') return null
    const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }
    return w.AudioContext || w.webkitAudioContext || null
}

/** ¿Este navegador puede grabar con Web Audio? (micrófono + AudioContext con ScriptProcessor) */
export function canRecordPcm(): boolean {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return false
    const md = navigator.mediaDevices
    return !!(md && typeof md.getUserMedia === 'function' && audioCtor())
}

export interface PcmRecorder {
    /** Pide el micrófono y empieza a grabar (lanza el error de getUserMedia si se niega). */
    start: () => Promise<void>
    /** Termina y devuelve el WAV (16 kHz, mono, 16 bits). */
    stop: () => Blob
    /** Termina sin devolver nada (cerrar la ventana). */
    cancel: () => void
}

/** Crear DENTRO del toque del usuario. */
export function createPcmRecorder(): PcmRecorder {
    const Ctor = audioCtor()
    if (!Ctor) throw new Error('Sin Web Audio')
    const ctx = new Ctor()
    let stream: MediaStream | null = null
    let source: MediaStreamAudioSourceNode | null = null
    let proc: ScriptProcessorNode | null = null
    const chunks: Float32Array[] = []

    const release = () => {
        try { if (proc) proc.disconnect() } catch { /* nada */ }
        try { if (source) source.disconnect() } catch { /* nada */ }
        if (proc) proc.onaudioprocess = null
        if (stream) stream.getTracks().forEach((t) => t.stop())
        try { if (typeof ctx.close === 'function') void ctx.close() } catch { /* nada */ }
        proc = null; source = null; stream = null
    }

    return {
        async start() {
            // Despertar el contexto mientras seguimos dentro del toque
            try { if (ctx.state === 'suspended') void ctx.resume() } catch { /* nada */ }
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true })
            } catch (e) {
                release()
                throw e
            }
            try { if (ctx.state === 'suspended') await ctx.resume() } catch { /* nada */ }
            source = ctx.createMediaStreamSource(stream)
            proc = ctx.createScriptProcessor(4096, 1, 1)
            proc.onaudioprocess = (ev) => {
                chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)))
            }
            source.connect(proc)
            proc.connect(ctx.destination) // Safari solo procesa si el nodo está conectado a la salida
        },
        stop() {
            const rate = ctx.sampleRate
            release()
            return encodeWav(chunks, rate)
        },
        cancel() {
            release()
            chunks.length = 0
        },
    }
}

/** Une, baja a 16 kHz (promediando) y escribe un WAV PCM de 16 bits. */
export function encodeWav(chunks: Float32Array[], inputRate: number): Blob {
    let total = 0
    for (const c of chunks) total += c.length
    const ratio = inputRate / TARGET_RATE
    const outLen = Math.floor(total / ratio)
    const samples = new Int16Array(outLen)
    // Recorrer las muestras de entrada sin unirlas en un solo arreglo enorme
    let ci = 0, offset = 0
    const at = (i: number): number => {
        while (ci < chunks.length && i >= offset + chunks[ci].length) { offset += chunks[ci].length; ci++ }
        return ci < chunks.length ? chunks[ci][i - offset] : 0
    }
    for (let o = 0; o < outLen; o++) {
        const start = Math.floor(o * ratio)
        const end = Math.min(total, Math.floor((o + 1) * ratio))
        let sum = 0, n = 0
        for (let i = start; i < end; i++) { sum += at(i); n++ }
        const v = Math.max(-1, Math.min(1, n ? sum / n : 0))
        samples[o] = v < 0 ? v * 0x8000 : v * 0x7fff
    }
    const buffer = new ArrayBuffer(44 + samples.length * 2)
    const view = new DataView(buffer)
    const str = (p: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(p + i, s.charCodeAt(i)) }
    str(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE')
    str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, TARGET_RATE, true); view.setUint32(28, TARGET_RATE * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
    str(36, 'data'); view.setUint32(40, samples.length * 2, true)
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true)
    return new Blob([buffer], { type: 'audio/wav' })
}
