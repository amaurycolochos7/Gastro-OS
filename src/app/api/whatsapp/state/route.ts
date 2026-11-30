import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { BotUnreachableError, botCheckNumber, botConfigured, botStatus, sessionKeyFor } from '@/lib/whatsapp/bot'
import { normalizePhone, toWhatsApp } from '@/lib/whatsapp/phone'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/**
 * Para el POS (cualquier miembro del negocio):
 *   GET /api/whatsapp/state            → { enabled, connected }
 *   GET /api/whatsapp/state?phone=961… → además { number: 'yes' | 'no' | 'unknown' }
 *
 * "number" evita el caso real que dejaba a clientes sin avisos: un dígito mal escrito en el
 * teléfono → "Ese número no tiene WhatsApp". El POS lo avisa antes de guardar.
 * Las respuestas por número se guardan en memoria 12 h (un número no cambia de un momento a otro
 * y así no se le pregunta a WhatsApp en cada tecla ni en cada pedido del mismo cliente).
 */
const NUMBER_TTL_MS = 12 * 60 * 60 * 1000
const numberCache = new Map<string, { registered: boolean; at: number }>()

export async function GET(request: Request) {
    const member = await requireActiveMember()
    if (!member) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    const headers = { 'Cache-Control': 'no-store' }

    const { data: settings } = await createAdminClient()
        .from('wa_settings').select('enabled').eq('business_id', member.businessId).maybeSingle()
    const enabled = !!settings?.enabled
    if (!enabled) return NextResponse.json({ enabled: false, connected: false, number: 'unknown' }, { headers })
    // Activado pero sin servicio del bot configurado: cuenta como desconectado (el POS lo avisa).
    if (!botConfigured()) return NextResponse.json({ enabled: true, connected: false, number: 'unknown' }, { headers })

    const key = sessionKeyFor(member.businessId)
    let connected = false
    try {
        connected = !!(await botStatus(key)).isConnected
    } catch {
        connected = false
    }

    const phone = normalizePhone(new URL(request.url).searchParams.get('phone'))
    if (!phone) return NextResponse.json({ enabled, connected }, { headers })

    const cacheKey = `${member.businessId}:${phone}`
    const hit = numberCache.get(cacheKey)
    if (hit && Date.now() - hit.at < NUMBER_TTL_MS) {
        return NextResponse.json({ enabled, connected, number: hit.registered ? 'yes' : 'no' }, { headers })
    }
    if (!connected) return NextResponse.json({ enabled, connected, number: 'unknown' }, { headers })
    try {
        const { registered } = await botCheckNumber(key, toWhatsApp(phone))
        numberCache.set(cacheKey, { registered, at: Date.now() })
        if (numberCache.size > 5000) numberCache.delete(numberCache.keys().next().value as string)
        return NextResponse.json({ enabled, connected, number: registered ? 'yes' : 'no' }, { headers })
    } catch (e) {
        // Bot reiniciando o la ruta aún no desplegada: no se sabe (el POS no muestra nada).
        if (!(e instanceof BotUnreachableError)) console.warn('[wa-state] no pude comprobar el número:', (e as Error).message)
        return NextResponse.json({ enabled, connected, number: 'unknown' }, { headers })
    }
}
