import { after, NextResponse } from 'next/server'
import { verifyChatbotRequest } from '@/lib/whatsapp/chatbot/inbound-auth'
import { acceptInbound, type InboundPayload } from '@/lib/whatsapp/chatbot/service'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Mensajes que LLEGAN al WhatsApp de un negocio con el bot conversacional activo. Solo lo llama el bot (red interna),
 * con firma HMAC (ver inbound-auth.ts). Responde al instante; la conversación sigue en segundo plano.
 */
export async function POST(request: Request) {
    const raw = await request.text()
    // Texto y ubicación son pequeños; solo una nota de voz puede pesar más (hasta ~2 MB en base64).
    if (raw.length > 2_500_000 || !verifyChatbotRequest(request.headers, raw, process.env.WHATSAPP_BOT_API_KEY)) {
        return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    }
    let payload: InboundPayload
    try {
        payload = JSON.parse(raw) as InboundPayload
    } catch {
        return NextResponse.json({ error: 'Formato inválido' }, { status: 400 })
    }
    if (raw.length > 8_000 && payload?.kind !== 'audio') return NextResponse.json({ error: 'Demasiado grande' }, { status: 413 })
    after(async () => {
        try { await acceptInbound(payload) } catch (e) { console.error('[wa-bot] inbound:', (e as Error).message) }
    })
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
