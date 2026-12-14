import { NextResponse } from 'next/server'
import { createWebOrder } from '@/lib/web-menu/order'
import { adminConfigured } from '@/lib/supabase/admin'
import type { WebOrderInput } from '@/lib/web-menu/types'

export const dynamic = 'force-dynamic'

/** Pedido hecho en la página pública del menú: guarda un borrador y devuelve el enlace de WhatsApp con su código. */
export async function POST(request: Request) {
    if (!adminConfigured()) return NextResponse.json({ ok: false, error: 'Servicio no disponible.' }, { status: 503 })
    const raw = await request.text()
    if (raw.length > 20_000) return NextResponse.json({ ok: false, error: 'Pedido demasiado grande.' }, { status: 413 })
    let body: WebOrderInput
    try { body = JSON.parse(raw) as WebOrderInput } catch { return NextResponse.json({ ok: false, error: 'Pedido inválido.' }, { status: 400 }) }
    const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || request.headers.get('x-real-ip') || 'desconocida'
    const r = await createWebOrder(body, ip)
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status, headers: { 'Cache-Control': 'no-store' } })
    return NextResponse.json({ ok: true, code: r.code, whatsappUrl: r.whatsappUrl, total: r.total }, { headers: { 'Cache-Control': 'no-store' } })
}
