// Quien manda los avisos de WhatsApp. Corre dentro del servidor de Next.js (lo arranca
// src/instrumentation.ts) y vacía la tabla wa_outbox que llena el trigger de `orders`.
//
// Mismas reglas que el worker de Forbice:
//  - UN mensaje a la vez, con 1–3 s de pausa entre uno y otro: nunca en ráfaga.
//  - Si el bot está caído o el WhatsApp desconectado, el mensaje espera (no gasta intentos).
//  - 3 intentos como máximo por errores del envío.
//  - Un aviso de pedido solo tiene sentido al momento: si no salió en 2 h, se da por perdido.
//  - El texto se arma al ENVIAR, no al encolar: así el resumen lleva los productos ya guardados.
import { adminConfigured, createAdminClient } from '@/lib/supabase/admin'
import { BotUnreachableError, botConfigured, botSendMessage, sessionKeyFor } from './bot'
import { toWhatsApp } from './phone'
import { DEFAULT_TEMPLATES, renderTemplate, type ServiceType, type WaKind } from './templates'

const TICK_MS = 3_000
const PER_TICK = 5
const GAP_MS: [number, number] = [1_000, 3_000]
const MAX_ATTEMPTS = 3
const EXPIRE_MS = 2 * 60 * 60 * 1000
const WAIT_BOT_MS = 30_000

type Job = {
    id: string
    business_id: string
    order_id: string
    kind: WaKind
    phone: string
    attempts: number
    created_at: string
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const rand = ([a, b]: [number, number]) => a + Math.floor(Math.random() * (b - a))
const later = (ms: number) => new Date(Date.now() + ms).toISOString()

let started = false
let busy = false
let lastClaimError = ''

export function startWaWorker() {
    if (started) return
    started = true
    if (!botConfigured() || !adminConfigured()) {
        console.log('[wa-worker] desactivado: falta WHATSAPP_BOT_API_KEY o SUPABASE_SERVICE_ROLE_KEY')
        return
    }
    console.log('[wa-worker] iniciado')
    const t = setInterval(() => { void tick() }, TICK_MS)
    t.unref?.()
}

async function tick() {
    if (busy) return
    busy = true
    try {
        const db = createAdminClient()
        for (let n = 0; n < PER_TICK; n++) {
            const { data, error } = await db.rpc('wa_outbox_claim', { p_limit: 1 })
            if (error) {
                // Típicamente: falta correr supabase/whatsapp.sql. Se avisa una vez, no cada 3 s.
                if (error.message !== lastClaimError) console.error('[wa-worker] no pude leer la cola:', error.message)
                lastClaimError = error.message
                break
            }
            lastClaimError = ''
            const job = (data as Job[] | null)?.[0]
            if (!job) break
            await processJob(job).catch(e => console.error('[wa-worker] error con', job.id, e))
            await sleep(rand(GAP_MS))
        }
    } finally {
        busy = false
    }
}

async function processJob(job: Job) {
    const db = createAdminClient()
    const finish = (patch: Record<string, unknown>) =>
        db.from('wa_outbox').update({ ...patch, locked_at: null }).eq('id', job.id)
    // Devolver a la cola sin gastar el intento que se acaba de contar al reclamarlo.
    const retryLater = (ms: number, why: string) =>
        finish({ status: 'pending', send_after: later(ms), attempts: Math.max(0, job.attempts - 1), last_error: why })

    if (Date.now() - new Date(job.created_at).getTime() > EXPIRE_MS) {
        return finish({ status: 'failed', last_error: 'Caducó: no se pudo mandar a tiempo (¿WhatsApp desconectado?).' })
    }

    const [{ data: order }, { data: settings }] = await Promise.all([
        db.from('orders')
            .select('id, folio, status, service_type, customer_name, total_snapshot, created_at, businesses(name)')
            .eq('id', job.order_id)
            .single(),
        db.from('wa_settings').select('*').eq('business_id', job.business_id).maybeSingle(),
    ])

    if (!order) return finish({ status: 'skipped', last_error: 'La orden ya no existe.' })
    if (order.status === 'CANCELLED') return finish({ status: 'skipped', last_error: 'La orden se canceló.' })
    if (!settings?.enabled) return finish({ status: 'skipped', last_error: 'WhatsApp apagado en Ajustes.' })
    if (!settings[`${job.kind}_enabled`]) return finish({ status: 'skipped', last_error: 'Este aviso está apagado en Ajustes.' })

    const { data: items } = await db
        .from('order_items')
        .select('name_snapshot, quantity, price_snapshot, notes')
        .eq('order_id', job.order_id)

    if (job.kind === 'summary' && (!items || items.length === 0)) {
        // Los productos se guardan justo después de la orden: se espera un poco antes de rendirse.
        if (Date.now() - new Date(order.created_at).getTime() < 60_000) return retryLater(10_000, 'Esperando los productos del pedido.')
        return finish({ status: 'skipped', last_error: 'La orden no tiene productos.' })
    }

    const list = (items ?? []).map(i => ({
        name: i.name_snapshot as string,
        quantity: Number(i.quantity),
        price: Number(i.price_snapshot),
        notes: i.notes as string | null,
    }))
    const total = order.total_snapshot != null
        ? Number(order.total_snapshot)
        : list.reduce((s, i) => s + i.price * i.quantity, 0)
    const business = order.businesses as unknown as { name: string } | null
    const template = (settings[`${job.kind}_template`] as string | null)?.trim() || DEFAULT_TEMPLATES[job.kind]
    const body = renderTemplate(template, {
        customerName: order.customer_name,
        businessName: business?.name || '',
        folio: order.folio,
        serviceType: (order.service_type as ServiceType) || 'dine_in',
        total,
        items: list,
    })

    try {
        await botSendMessage(sessionKeyFor(job.business_id), toWhatsApp(job.phone), body)
        await finish({ status: 'sent', sent_at: new Date().toISOString(), body, last_error: null })
    } catch (e) {
        if (e instanceof BotUnreachableError) {
            return retryLater(WAIT_BOT_MS, 'WhatsApp desconectado o el servicio no responde. Se reintentará solo.')
        }
        const msg = (e as Error).message || 'Error al enviar'
        if (/not registered/i.test(msg)) {
            return finish({ status: 'failed', body, last_error: 'Ese número no tiene WhatsApp.' })
        }
        if (job.attempts >= MAX_ATTEMPTS) return finish({ status: 'failed', body, last_error: msg })
        return finish({ status: 'pending', send_after: later(20_000 * job.attempts), last_error: msg })
    }
}
