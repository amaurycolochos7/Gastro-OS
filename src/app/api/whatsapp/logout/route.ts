import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { BotUnreachableError, botLogout, sessionKeyFor } from '@/lib/whatsapp/bot'

export const dynamic = 'force-dynamic'

/** Desvincula el WhatsApp del negocio (cierra la sesión y borra sus credenciales en el bot). */
export async function POST() {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })
    try {
        await botLogout(sessionKeyFor(owner.businessId))
        return NextResponse.json({ ok: true })
    } catch (e) {
        const error = e instanceof BotUnreachableError
            ? 'El servicio de WhatsApp no está disponible ahora. Inténtalo en un momento.'
            : (e as Error).message
        return NextResponse.json({ ok: false, error })
    }
}
