import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Diagnóstico de sesiones: el navegador avisa cuando tuvo que recuperar la sesión desde su copia de
 * seguridad. Solo escribe una línea en el registro del servidor (tipo de evento y navegador); no guarda
 * nada ni recibe tokens. Tope en memoria para que no se pueda usar para llenar el registro.
 */
const EVENTS = new Set(['recovered', 'recover_failed'])
let windowStart = 0
let count = 0

export async function POST(request: Request) {
    const now = Date.now()
    if (now - windowStart > 60_000) { windowStart = now; count = 0 }
    if (++count > 30) return new NextResponse(null, { status: 204 })

    let event = ''
    try {
        const raw = await request.text()
        event = String((JSON.parse(raw.slice(0, 200)) as { event?: unknown }).event || '')
    } catch { /* cuerpo inválido */ }
    if (EVENTS.has(event)) {
        const ua = (request.headers.get('user-agent') || '').replace(/[^\x20-\x7E]/g, '').slice(0, 90)
        console.warn(`[session] ${event} ua="${ua}"`)
    }
    return new NextResponse(null, { status: 204 })
}
