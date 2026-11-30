import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Dictado del POS: recibe el audio grabado en el navegador (cualquier navegador con micrófono:
 * Edge, Safari, Chrome…) y lo transcribe con el servicio Whisper del VPS (el mismo de AquíCompras).
 * El audio no se guarda. Para mejorar el reconocimiento se le pasan los nombres del menú del negocio.
 *
 * Entorno: WHISPER_URL (p. ej. http://aquicompras-whisper:8000) y WHISPER_TOKEN.
 * Body: multipart con `audio` (archivo). Respuesta: { text } | { error }
 */
const MAX_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 50_000
/** Whisper inventa estas frases cuando solo hay silencio o ruido. */
const HALLUCINATIONS = [/amara\.org/i, /subt[ií]tulos? (realizados|por|de)/i, /gracias por (ver|mirar|su atenci[oó]n)/i, /suscr[ií]bete/i, /^\W*(m[uú]sica|aplausos|\.+)\W*$/i]

// Tope por negocio (en memoria): 40 dictados por minuto es más que suficiente para un mostrador.
const hits = new Map<string, number[]>()
function allowed(businessId: string): boolean {
    const now = Date.now()
    const recent = (hits.get(businessId) || []).filter((t) => now - t < 60_000)
    if (recent.length >= 40) { hits.set(businessId, recent); return false }
    recent.push(now)
    hits.set(businessId, recent)
    return true
}

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export async function POST(request: Request) {
    const member = await requireActiveMember()
    if (!member) return json({ error: 'Tu sesión terminó. Vuelve a entrar para dictar.' }, 401)
    if (!allowed(member.businessId)) return json({ error: 'Demasiados dictados seguidos. Espera un momento.' }, 429)

    const base = process.env.WHISPER_URL?.trim()
    const token = process.env.WHISPER_TOKEN?.trim()
    if (!base || !token) return json({ error: 'El dictado por voz no está configurado en el servidor.' }, 503)

    const declared = Number(request.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_BYTES + 64 * 1024) return json({ error: 'El audio es demasiado largo. Dicta por partes.' }, 413)

    let audio: File | null = null
    try {
        const form = await request.formData()
        const f = form.get('audio')
        audio = f instanceof File ? f : null
    } catch {
        return json({ error: 'No llegó el audio.' }, 400)
    }
    if (!audio || audio.size < 64) return json({ error: 'No se escuchó nada. Intenta de nuevo.' }, 422)
    if (audio.size > MAX_BYTES) return json({ error: 'El audio es demasiado largo. Dicta por partes.' }, 413)

    // Vocabulario: nombres del menú y de las categorías del negocio (máx. 600 caracteres)
    const db = createAdminClient()
    const [{ data: products }, { data: categories }] = await Promise.all([
        db.from('products').select('name').eq('business_id', member.businessId).is('deleted_at', null).limit(200),
        db.from('categories').select('name').eq('business_id', member.businessId).limit(50),
    ])
    const words = [...(categories || []), ...(products || [])].map((r) => String(r.name).trim()).filter(Boolean)
    let prompt = 'Pedido de restaurante en México: cantidades, a domicilio, para llevar, paga con, el número es.'
    for (const w of words) { if (prompt.length + w.length + 2 > 600) break; prompt += ` ${w},` }

    const fd = new FormData()
    fd.set('audio', audio, audio.name || 'dictado.webm')
    fd.set('prompt', prompt)
    fd.set('language', 'es')

    let endpoint: string
    try { endpoint = new URL('/transcribe', base).toString() } catch { return json({ error: 'El dictado por voz no está configurado en el servidor.' }, 503) }

    try {
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'x-token': token },
            body: fd,
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: 'no-store',
        })
        if (res.status === 503) return json({ error: 'El servicio de voz está ocupado. Intenta en unos segundos.' }, 503)
        if (res.status === 413) return json({ error: 'El audio es demasiado largo. Dicta por partes.' }, 413)
        if (res.status === 422) return json({ error: 'No se pudo leer el audio. Intenta de nuevo.' }, 422)
        if (!res.ok) return json({ error: 'No se pudo transcribir. Intenta de nuevo.' }, 502)
        const data = (await res.json()) as { text?: unknown }
        let text = typeof data.text === 'string' ? data.text.replace(/\s+/g, ' ').trim().slice(0, 4000) : ''
        if (HALLUCINATIONS.some((re) => re.test(text))) text = ''
        if (!text) return json({ error: 'No se escuchó nada. Acércate al micrófono e intenta de nuevo.' }, 422)
        return json({ text })
    } catch {
        return json({ error: 'El servicio de voz no respondió. Intenta de nuevo.' }, 504)
    }
}
