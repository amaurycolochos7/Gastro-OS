import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { aiConfigured } from '@/lib/whatsapp/chatbot/openai'
import { syncBotFlags } from '@/lib/whatsapp/chatbot/sync'

export const dynamic = 'force-dynamic'

/** ¿Está lista la IA en este servidor? (para avisar en Ajustes). */
export async function GET() {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    return NextResponse.json({ ai: aiConfigured() }, { headers: { 'Cache-Control': 'no-store' } })
}

/** Enciende o apaga el bot conversacional del negocio y avisa al bot al momento. Body: { enabled: boolean } */
export async function POST(request: Request) {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })
    const body = await request.json().catch(() => ({})) as { enabled?: unknown }
    if (typeof body.enabled !== 'boolean') return NextResponse.json({ ok: false, error: 'Falta enabled' }, { status: 400 })
    if (body.enabled && !aiConfigured()) {
        return NextResponse.json({ ok: false, error: 'La inteligencia artificial todavía no está configurada en el servidor.' }, { status: 503 })
    }
    const { error } = await createAdminClient()
        .from('wa_settings')
        .upsert({ business_id: owner.businessId, bot_enabled: body.enabled, updated_at: new Date().toISOString() }, { onConflict: 'business_id' })
    if (error) return NextResponse.json({ ok: false, error: 'No se pudo guardar.' }, { status: 500 })
    const sync = await syncBotFlags()
    return NextResponse.json({ ok: true, synced: sync.ok })
}
