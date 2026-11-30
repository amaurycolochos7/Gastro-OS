import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { BotUnreachableError, botSendMessage, sessionKeyFor } from '@/lib/whatsapp/bot'
import { normalizePhone, toWhatsApp } from '@/lib/whatsapp/phone'

export const dynamic = 'force-dynamic'

/** Manda un mensaje de prueba a un número (normalmente el del propio dueño). */
export async function POST(request: NextRequest) {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })

    const body = await request.json().catch(() => ({}))
    const phone = normalizePhone(body?.phone)
    if (!phone) return NextResponse.json({ ok: false, error: 'Escribe un número de 10 dígitos.' }, { status: 400 })

    try {
        await botSendMessage(
            sessionKeyFor(owner.businessId),
            toWhatsApp(phone),
            `✅ Mensaje de prueba de *${owner.businessName || 'GastroOS'}*.\nSi lo recibiste, los avisos de pedidos ya funcionan.`,
        )
        return NextResponse.json({ ok: true })
    } catch (e) {
        if (e instanceof BotUnreachableError) {
            return NextResponse.json({ ok: false, error: 'Tu WhatsApp no está conectado ahora.' })
        }
        const msg = (e as Error).message
        return NextResponse.json({ ok: false, error: /not registered/i.test(msg) ? 'Ese número no tiene WhatsApp.' : msg })
    }
}
