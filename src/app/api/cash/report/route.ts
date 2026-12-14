import { NextResponse } from 'next/server'
import { getSessionMember } from '@/lib/auth/member'
import { createAdminClient } from '@/lib/supabase/admin'
import { BotUnreachableError, botConfigured, botSendMessage, botStatus, sessionKeyFor } from '@/lib/whatsapp/bot'
import { toWhatsApp } from '@/lib/whatsapp/phone'
import { buildShiftReport, DEFAULT_CARD_FEE, mergeShiftExtras, type ShiftExtras } from '@/lib/cash/report'
import type { CashRegisterSummary } from '@/lib/types'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const REPORT_ROLES = ['OWNER', 'ADMIN', 'CASHIER']
const mask = (phone: string) => `•••• ${phone.slice(-4)}`
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Estado para la pantalla de cierre: a quién se manda y si WhatsApp está listo. */
export async function GET() {
    const me = await getSessionMember()
    if (!me || !REPORT_ROLES.includes(me.role)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const { data: settings } = await createAdminClient()
        .from('wa_settings').select('report_phones').eq('business_id', me.businessId).maybeSingle()
    const phones: string[] = settings?.report_phones || []

    let whatsapp: 'connected' | 'disconnected' | 'off' = 'off'
    if (phones.length > 0 && botConfigured()) {
        try {
            whatsapp = (await botStatus(sessionKeyFor(me.businessId))).isConnected ? 'connected' : 'disconnected'
        } catch {
            whatsapp = 'disconnected'
        }
    }
    // `chats`: números con lada para abrir el chat del dueño en WhatsApp si el envío automático no sale.
    return NextResponse.json(
        { recipients: phones.map(mask), chats: phones.map(toWhatsApp), whatsapp },
        { headers: { 'Cache-Control': 'no-store' } },
    )
}

/**
 * Manda el reporte del turno por WhatsApp a los números que el dueño configuró.
 * El servidor vuelve a calcular todo desde la base (el cliente solo manda lo que el cajero captura:
 * efectivo contado, sueldo, fondo y notas).
 * Body: { registerId, countedCash, payroll, keepFloat, notes? }
 */
export async function POST(request: Request) {
    const me = await getSessionMember()
    if (!me || !REPORT_ROLES.includes(me.role)) return NextResponse.json({ ok: false, error: 'No autorizado' }, { status: 401 })

    const body = await request.json().catch(() => ({}))
    const registerId = typeof body?.registerId === 'string' ? body.registerId : ''
    const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 10_000_000 ? n : NaN }
    const countedCash = num(body?.countedCash)
    const payroll = num(body?.payroll ?? 0)
    const keepFloat = num(body?.keepFloat ?? 0)
    const notes = typeof body?.notes === 'string' ? body.notes.slice(0, 500) : ''
    if (!registerId || [countedCash, payroll, keepFloat].some(Number.isNaN)) {
        return NextResponse.json({ ok: false, error: 'Faltan datos del cierre.' }, { status: 400 })
    }

    const db = createAdminClient()
    const { data: register } = await db.from('cash_registers').select('*')
        .eq('id', registerId).eq('business_id', me.businessId).is('deleted_at', null).maybeSingle()
    if (!register) return NextResponse.json({ ok: false, error: 'No encontré ese turno.' }, { status: 404 })
    if (register.opened_by !== me.userId && !['OWNER', 'ADMIN'].includes(me.role)) {
        return NextResponse.json({ ok: false, error: 'Ese turno es de otra persona.' }, { status: 403 })
    }
    if (register.status !== 'open') return NextResponse.json({ ok: false, error: 'Ese turno ya está cerrado.' }, { status: 409 })

    const [{ data: settings }, { data: business }, { data: summary, error: sumErr }, { data: cashier }, { data: shiftExtras }] = await Promise.all([
        db.from('wa_settings').select('report_phones').eq('business_id', me.businessId).maybeSingle(),
        db.from('businesses').select('name, card_fee_percent, card_fee_vat_percent').eq('id', me.businessId).maybeSingle(),
        db.rpc('get_cash_register_summary', { p_cash_register_id: registerId }),
        db.auth.admin.getUserById(register.opened_by),
        // Extras vendidos con su importe (opcional: sin la función el reporte sale igual, solo sin ese desglose).
        db.rpc('get_shift_extras', { p_cash_register_id: registerId }),
    ])
    if (sumErr || !summary) return NextResponse.json({ ok: false, error: 'No pude armar el resumen del turno.' }, { status: 500 })

    const phones: string[] = settings?.report_phones || []
    if (phones.length === 0) {
        return NextResponse.json({ ok: false, code: 'no_recipients', error: 'Todavía no hay números para recibir el reporte. El dueño los agrega en WhatsApp.' })
    }

    const meta = (cashier?.user?.user_metadata || {}) as { full_name?: string }
    const text = buildShiftReport({
        businessName: business?.name || 'GastroOS',
        cashierName: meta.full_name || cashier?.user?.email || 'Cajero',
        openedAt: register.opened_at,
        closedAt: new Date().toISOString(),
        summary: mergeShiftExtras(summary as CashRegisterSummary, shiftExtras as ShiftExtras | null),
        close: { countedCash, payroll, keepFloat },
        notes,
        cardFee: {
            percent: Number(business?.card_fee_percent ?? DEFAULT_CARD_FEE.percent),
            vatPercent: Number(business?.card_fee_vat_percent ?? DEFAULT_CARD_FEE.vatPercent),
        },
    })

    const sessionKey = sessionKeyFor(me.businessId)
    const results: { to: string; ok: boolean; error?: string }[] = []
    // Tope total: el cajero no se queda esperando. Cada envío tiene su propio tope y, si se agota el tiempo, los
    // números que faltan se marcan como no enviados (el cajero los manda a mano desde su WhatsApp).
    const deadline = Date.now() + 50_000
    for (let i = 0; i < phones.length; i++) {
        if (i > 0) await sleep(1500)
        const left = deadline - Date.now()
        if (left < 8_000) {
            results.push({ to: mask(phones[i]), ok: false, error: 'WhatsApp tardó demasiado. Envíalo desde tu WhatsApp.' })
            continue
        }
        try {
            await botSendMessage(sessionKey, toWhatsApp(phones[i]), text, Math.min(left, 45_000))
            results.push({ to: mask(phones[i]), ok: true })
        } catch (e) {
            const raw = (e as Error).message || ''
            const error = /reconectando/i.test(raw) || /aborted|timeout|timed out/i.test(raw)
                ? 'WhatsApp se está reconectando o tardó demasiado. Intenta de nuevo o envíalo desde tu WhatsApp.'
                : e instanceof BotUnreachableError
                    ? 'WhatsApp está desconectado. El dueño lo reconecta en el menú WhatsApp.'
                    : /not registered/i.test(raw) ? 'Ese número no tiene WhatsApp.'
                        : 'No se pudo enviar. Intenta de nuevo.'
            results.push({ to: mask(phones[i]), ok: false, error })
        }
    }

    const anyOk = results.some(r => r.ok)
    await db.from('cash_registers').update({
        report_text: text,
        report_sent_at: anyOk ? new Date().toISOString() : null,
        report_sent_to: results,
    }).eq('id', registerId)

    return NextResponse.json({ ok: anyOk, results, error: anyOk ? undefined : results[0]?.error })
}
