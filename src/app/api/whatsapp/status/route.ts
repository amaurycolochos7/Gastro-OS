import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { BotUnreachableError, botConfigured, botHealth, botQr, botStatus, pairErrorText, sessionKeyFor } from '@/lib/whatsapp/bot'

export const dynamic = 'force-dynamic'

/**
 * Estado del WhatsApp del negocio para la pantalla de ajustes (se consulta cada pocos segundos).
 * El código para vincular nunca se guarda en la base: vive en la memoria del bot (igual que en Forbice).
 */
export async function GET() {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const headers = { 'Cache-Control': 'no-store' }

    if (!botConfigured()) return NextResponse.json({ service: 'unconfigured' }, { headers })
    if (!(await botHealth())) return NextResponse.json({ service: 'down' }, { headers })

    const key = sessionKeyFor(owner.businessId)
    try {
        const status = await botStatus(key)
        let code: string | null = null
        let codePhone: string | null = null
        if (!status.isConnected && (status.hasQr || status.pairing === 'ready')) {
            try {
                ({ code = null, codePhone = null } = await botQr(key))
            } catch {
                /* el código se renueva solo; se reintenta en el siguiente sondeo */
            }
        }
        return NextResponse.json(
            { service: 'up', status, code, codePhone, pairMsg: status.pairError ? pairErrorText(status.pairError) : null },
            { headers },
        )
    } catch (e) {
        if (e instanceof BotUnreachableError) return NextResponse.json({ service: 'down' }, { headers })
        return NextResponse.json({ service: 'error', error: (e as Error).message }, { headers })
    }
}
