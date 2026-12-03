import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { renderTicketImage } from '@/lib/whatsapp/ticket-image'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Vista previa (solo dueño) de la imagen del ticket que se manda por WhatsApp: /api/whatsapp/ticket-image?orderId=… */
export async function GET(request: NextRequest) {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const orderId = request.nextUrl.searchParams.get('orderId') || ''
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return NextResponse.json({ error: 'Falta la orden' }, { status: 400 })
    const img = await renderTicketImage(owner.businessId, orderId)
    if (!img) return NextResponse.json({ error: 'La orden no existe' }, { status: 404 })
    return new NextResponse(new Uint8Array(img.png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } })
}
