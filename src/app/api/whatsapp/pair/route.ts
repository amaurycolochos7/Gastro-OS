import { NextRequest, NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { botPair, explainPairError, sessionKeyFor } from '@/lib/whatsapp/bot'
import { normalizePhone, toWhatsApp } from '@/lib/whatsapp/phone'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Pide el código de 8 letras para vincular el WhatsApp del negocio. El código llega después por /status. */
export async function POST(request: NextRequest) {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })

    const body = await request.json().catch(() => ({}))
    const phone = normalizePhone(body?.phone)
    if (!phone) return NextResponse.json({ ok: false, error: 'Revisa el número: escribe los 10 dígitos.' }, { status: 400 })

    try {
        await botPair(sessionKeyFor(owner.businessId), toWhatsApp(phone))
    } catch (e) {
        return NextResponse.json({ ok: false, error: explainPairError(e) }, { status: 200 })
    }

    // Se crea (o actualiza) la fila de ajustes: a partir de aquí el trigger empieza a encolar avisos.
    await createAdminClient()
        .from('wa_settings')
        .upsert({ business_id: owner.businessId, linked_phone: phone, updated_at: new Date().toISOString() }, { onConflict: 'business_id' })

    return NextResponse.json({ ok: true })
}
