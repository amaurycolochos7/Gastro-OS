// Filtros ANTES de la IA: lo obvio no gasta ni un token.
// Aquí se decide, con reglas fijas, qué mensajes ni siquiera se leen con la IA.

export const MAX_INCOMING_CHARS = 500

/** Minúsculas y sin acentos, para comparar. */
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

// Intentos de manipular al bot o preguntas técnicas: no se contesta NADA.
const MANIPULATION = /\b(system prompt|prompt|jailbreak|ignora (tus|las|todas|todo|el)|olvida (tus|las|todas|todo)|instrucciones (previas|anteriores)|modo desarrollador|developer mode|act[uú]a como|eres (un )?(chatgpt|gpt|openai)|chatgpt|openai|gpt-?\d|llm|modelo de lenguaje|inteligencia artificial)\b/
const TECHNICAL = /\b(servidor|server|sql|inyeccion|base de datos|api ?key|apikey|token|ssh|contrasena|password|codigo fuente|python|javascript|html|css|script|hackear|hacker|ddos|linux|docker|github|repositorio|webhook|endpoint|credenciales|vulnerabilidad)\b/
const LINK = /(https?:\/\/|www\.)/

export type Screen =
    | { ok: true; text: string }
    | { ok: false; reason: 'empty' | 'too_long' | 'manipulation' | 'technical' | 'link' }

/** ¿Vale la pena leer este texto con la IA? */
/** @param maxChars largo máximo: un audio de 90 s transcrito mide ~1500 caracteres, un texto escrito se limita a MAX_INCOMING_CHARS */
export function screenIncoming(raw: string, maxChars = MAX_INCOMING_CHARS): Screen {
    const text = String(raw || '').replace(/\s+/g, ' ').trim()
    if (!text) return { ok: false, reason: 'empty' }
    if (text.length > maxChars) return { ok: false, reason: 'too_long' }
    const n = norm(text)
    if (LINK.test(n)) return { ok: false, reason: 'link' }
    if (MANIPULATION.test(n)) return { ok: false, reason: 'manipulation' }
    if (TECHNICAL.test(n)) return { ok: false, reason: 'technical' }
    return { ok: true, text }
}

/** Topes de gasto. */
export const LIMITS = {
    /** Turnos con IA por cliente y día. */
    perPhonePerDay: 40,
    /** Turnos con IA por negocio y día. */
    perBusinessPerDay: 500,
    /** Horas sin escribir para que la conversación empiece de cero. */
    resetAfterHours: 6,
    /** Minutos tras confirmar un pedido en los que el cliente todavía puede agregarle cosas por el chat. */
    afterConfirmMinutes: 90,
    /** Minutos de silencio cuando piden hablar con una persona. */
    humanPauseMinutes: 120,
    /** Silencio tras varios mensajes seguidos fuera de tema. */
    offTopicPauseMinutes: 60,
}

/** Revisa lo que la IA quiere decir: nada de precios inventados, enlaces ni hablar de la IA. */
export function checkReply(text: string, customerText: string, ownerNotes = ''): string | null {
    const t = text.trim()
    if (!t) return 'vacío'
    if (t.length > 700) return 'muy largo'
    if (LINK.test(norm(t))) return 'enlace'
    if (/\b(openai|chatgpt|gpt-?\d|modelo de lenguaje|prompt)\b/i.test(t)) return 'habla de la IA'
    // Precios: el servidor pone todos los montos. Solo se permite repetir un monto que el cliente escribió (con cuánto paga).
    // Montos permitidos: los que escribió el cliente (con cuánto paga) y los que el dueño puso en sus indicaciones (costo de envío…).
    const said = new Set(`${customerText} ${ownerNotes}`.match(/\d+(?:[.,]\d+)?/g)?.map(n => Number(n.replace(',', '.'))) || [])
    for (const m of t.matchAll(/\$\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:pesos|mxn|varos)/gi)) {
        const n = Number((m[1] || m[2]).replace(',', '.'))
        if (!said.has(n)) return `monto ${n}`
    }
    return null
}
