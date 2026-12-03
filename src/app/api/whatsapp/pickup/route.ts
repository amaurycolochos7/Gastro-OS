import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { parsePickupPoints } from '@/lib/whatsapp/chatbot/types'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Puntos para recoger abiertos hoy (los que configuró el dueño en Ajustes → WhatsApp). Los usa el POS para avisar al cliente. */
export async function GET() {
    const member = await requireActiveMember()
    if (!member) return NextResponse.json({ points: [] }, { status: 401 })
    const { data } = await createAdminClient().from('wa_settings').select('bot_pickup_points').eq('business_id', member.businessId).maybeSingle()
    const points = parsePickupPoints(data?.bot_pickup_points).filter(p => p.open)
    return NextResponse.json({ points }, { headers: { 'Cache-Control': 'no-store' } })
}
