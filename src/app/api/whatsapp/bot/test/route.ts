import { NextResponse } from 'next/server'
import { requireOwner } from '@/lib/whatsapp/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { runTurn } from '@/lib/whatsapp/chatbot/engine'
import { screenIncoming } from '@/lib/whatsapp/chatbot/guard'
import { loadMenu } from '@/lib/whatsapp/chatbot/menu'
import { openAiModel } from '@/lib/whatsapp/chatbot/openai'
import { botSettingsFromRow, emptyState, type ChatState, type HistoryMsg } from '@/lib/whatsapp/chatbot/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const hits = new Map<string, number[]>()
function allowed(id: string): boolean {
    const now = Date.now()
    const recent = (hits.get(id) || []).filter(t => now - t < 60_000)
    if (recent.length >= 20) { hits.set(id, recent); return false }
    recent.push(now); hits.set(id, recent)
    return true
}

/**
 * Probador del bot (Ajustes → WhatsApp): corre EL MISMO motor que el bot real con los ajustes y el menú de hoy,
 * pero sin mandar nada por WhatsApp. El estado de la conversación va y viene en la petición.
 * Body: { message, state?, history?, shareLocation? }  →  { parts, state, history, reason, silent }
 */
export async function POST(request: Request) {
    const owner = await requireOwner()
    if (!owner) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!allowed(owner.businessId)) return NextResponse.json({ error: 'Muchas pruebas seguidas. Espera un momento.' }, { status: 429 })
    const callModel = openAiModel()
    if (!callModel) return NextResponse.json({ error: 'La inteligencia artificial todavía no está configurada en el servidor.' }, { status: 503 })

    const body = await request.json().catch(() => ({})) as { message?: unknown; state?: unknown; history?: unknown; shareLocation?: unknown }
    const shareLocation = body.shareLocation === true
    const message = typeof body.message === 'string' ? body.message : ''
    const history: HistoryMsg[] = Array.isArray(body.history)
        ? (body.history as HistoryMsg[]).filter(h => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string').slice(-12)
        : []
    const state: ChatState = { ...emptyState(), ...(body.state && typeof body.state === 'object' ? body.state as Partial<ChatState> : {}) }

    let text = ''
    if (!shareLocation) {
        const screen = screenIncoming(message)
        if (!screen.ok) {
            return NextResponse.json({ parts: [], state, history, reason: `filtro:${screen.reason}`, silent: true })
        }
        text = screen.text
    }

    const db = createAdminClient()
    const { data: srow } = await db.from('wa_settings').select('*').eq('business_id', owner.businessId).maybeSingle()
    const settings = botSettingsFromRow(srow)
    const menu = await loadMenu(db, owner.businessId, settings)

    const result = await runTurn({
        businessName: owner.businessName || 'tu negocio',
        settings, menu, state, history,
        input: { text, location: shareLocation ? { lat: 16.7516, lng: -93.1161, label: '' } : null, pushname: '' },
        callModel,
    })
    const userEntry = shareLocation ? '[ubicación de WhatsApp]' : text
    const nextHistory: HistoryMsg[] = [...history, { role: 'user' as const, content: userEntry }, ...result.historyParts.map(c => ({ role: 'assistant' as const, content: c }))].slice(-12)
    return NextResponse.json({ parts: result.parts, state: result.state, history: nextHistory, reason: result.reason, silent: result.parts.length === 0, submit: result.submit?.kind || null })
}
