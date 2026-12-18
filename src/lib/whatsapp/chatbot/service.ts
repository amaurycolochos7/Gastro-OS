// Bot conversacional: lo que pasa cuando LLEGA un mensaje al WhatsApp de un negocio con el bot activo.
// Solo servidor. Flujo: el bot reenvía el mensaje firmado → acceptInbound → pequeña espera para juntar mensajes seguidos
// → runTurn (IA con formato fijo, ver engine.ts) → se manda cada mensaje con «escribiendo…» y 5–8 s entre uno y otro.
import { createAdminClient } from '@/lib/supabase/admin'
import { botSendMessage, botSendTyping, sessionKeyFor } from '../bot'
import { normalizePhone, toWhatsApp } from '../phone'
import { ADDRESS_COLUMNS, LOCATION_ONLY_ADDRESS, coordsOf, plainReference, sortAddresses, type SavedAddress } from '@/lib/customers'
import { MENU_MARK, chatGate, runTurn } from './engine'
import { LIMITS, screenIncoming } from './guard'
import { loadMenu } from './menu'
import { openAiModel } from './openai'
import { submitToPos } from './orders'
import { handleWebOrder, parseWebCode } from './web-order'
import { audioFailedMessage, cantChangeMessage, submitFailedMessage } from './render'
import { transcribeAudio } from './transcribe'
import { botSettingsFromRow, emptyState, type BotSettings, type ChatState, type HistoryMsg, type KnownCustomer } from './types'

export type InboundPayload = {
    sessionKey: string
    from: string
    name: string
    kind: 'text' | 'location' | 'audio'
    body: string
    location: { lat: number; lng: number; label: string } | null
    /** Nota de voz: el audio en base64 (solo viaja en memoria) o el motivo por el que no llegó. */
    audio?: { mimetype?: string; base64?: string; seconds?: number | null; tooLong?: boolean; failed?: boolean } | null
    msgId: string | null
    timestamp: number | null
}

/** Segundos entre mensajes del bot (se ve más humano y WhatsApp lo ve como conversación normal). */
export const PACE_MS: [number, number] = [5_000, 8_000]
/** Una nota de voz de 90 s transcrita mide ~1500 caracteres (los mensajes escritos siguen limitados a 500). */
const AUDIO_MAX_CHARS = 1_800
const DEBOUNCE_MS = 2_500
const SLICE_MS = 400
const MAX_PER_MINUTE = 12

type Pending = { text: string; location: InboundPayload['location']; name: string; fromAudio?: boolean; failedAudio?: 'largo' | 'error' }
type Queue = {
    key: string
    businessId: string
    phone: string
    sessionKey: string
    buffer: Pending[]
    timer: ReturnType<typeof setTimeout> | null
    running: boolean
    rerun: boolean
    epoch: number
    lastInAt: number
    hits: number[]
}

const queues = new Map<string, Queue>()
const seenMsgs = new Map<string, number>()
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))
const rand = ([a, b]: [number, number]) => a + Math.floor(Math.random() * (b - a))
const log = (...a: unknown[]) => console.log('[wa-bot]', ...a)
const mxDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(d)

// ── Quién es quién: sessionKey → negocio con el bot activo (se refresca cada 20 s) ──
/** botOn = bot conversacional activo; con solo el menú en línea (botOn false) únicamente se atienden los pedidos con código WEB-. */
type BizRow = { businessId: string; settings: BotSettings; botOn: boolean }
let bizCache: { at: number; byKey: Map<string, BizRow> } | null = null

async function activeBusinesses(): Promise<Map<string, BizRow>> {
    if (bizCache && Date.now() - bizCache.at < 20_000) return bizCache.byKey
    const { data } = await createAdminClient().from('wa_settings').select('*').or('bot_enabled.eq.true,web_menu_enabled.eq.true')
    const byKey = new Map<string, BizRow>()
    for (const row of data || []) {
        byKey.set(sessionKeyFor(row.business_id as string), { businessId: row.business_id as string, settings: botSettingsFromRow(row), botOn: row.bot_enabled === true })
    }
    bizCache = { at: Date.now(), byKey }
    return byKey
}
export const forgetBotCache = () => { bizCache = null }

// Vocabulario del menú para que Whisper escriba bien los nombres (se refresca cada 5 min).
const vocabCache = new Map<string, { at: number; words: string[] }>()
async function menuVocabulary(businessId: string): Promise<string[]> {
    const hit = vocabCache.get(businessId)
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.words
    const db = createAdminClient()
    const [{ data: products }, { data: categories }] = await Promise.all([
        db.from('products').select('name').eq('business_id', businessId).is('deleted_at', null).limit(100),
        db.from('categories').select('name').eq('business_id', businessId).limit(30),
    ])
    const words = [...(categories || []), ...(products || [])].map(r => String(r.name).trim()).filter(Boolean)
    vocabCache.set(businessId, { at: Date.now(), words })
    return words
}

const audioHits = new Map<string, number[]>()
function audioAllowed(phone: string): boolean {
    const now = Date.now()
    const recent = (audioHits.get(phone) || []).filter(t => now - t < 60_000)
    if (recent.length >= 6) { audioHits.set(phone, recent); return false }
    recent.push(now); audioHits.set(phone, recent)
    return true
}

/** Entrada de un mensaje del cliente. Rápido: solo filtra y encola; lo demás ocurre en segundo plano. */
export async function acceptInbound(p: InboundPayload): Promise<string> {
    if (!p || typeof p.sessionKey !== 'string' || typeof p.from !== 'string') return 'ignorado:formato'
    const biz = (await activeBusinesses()).get(p.sessionKey)
    if (!biz) return 'ignorado:bot_apagado'

    const phone = normalizePhone(p.from)
    if (!phone) return 'ignorado:telefono'

    if (p.msgId) {
        const now = Date.now()
        for (const [k, t] of seenMsgs) if (now - t > 10 * 60_000) seenMsgs.delete(k)
        if (seenMsgs.has(p.msgId)) return 'ignorado:repetido'
        seenMsgs.set(p.msgId, now)
    }

    let text = ''
    let location: InboundPayload['location'] = null
    let fromAudio = false
    let failedAudio: Pending['failedAudio']
    const arrivedAt = Date.now()
    if (p.kind === 'audio') {
        // Nota de voz: se transcribe aquí y de ahí en adelante se trata exactamente como un mensaje de texto.
        if (!audioAllowed(phone)) return 'ignorado:demasiados_audios'
        const a = p.audio
        if (a?.tooLong) failedAudio = 'largo'
        else if (!a || a.failed || typeof a.base64 !== 'string' || !a.base64) failedAudio = 'error'
        else {
            const t = await transcribeAudio(a.base64, String(a.mimetype || 'audio/ogg'), await menuVocabulary(biz.businessId).catch(() => []))
            log(phone.slice(-4), 'audio', t.ok ? `transcrito (${t.text.length} caracteres, ${Date.now() - arrivedAt} ms)` : `sin texto: ${t.reason}`)
            if (!t.ok) failedAudio = t.reason === 'muy_grande' ? 'largo' : 'error'
            else {
                const screen = screenIncoming(t.text, AUDIO_MAX_CHARS)
                if (!screen.ok) return `ignorado:${screen.reason}`
                text = screen.text
                fromAudio = true
            }
        }
    } else if (p.kind === 'location' && p.location && Number.isFinite(p.location.lat) && Number.isFinite(p.location.lng)
        && Math.abs(p.location.lat) <= 90 && Math.abs(p.location.lng) <= 180) {
        location = { lat: p.location.lat, lng: p.location.lng, label: String(p.location.label || '').slice(0, 200) }
    } else if (p.kind === 'text') {
        const screen = screenIncoming(p.body)
        if (!screen.ok) return `ignorado:${screen.reason}`
        text = screen.text
    } else return 'ignorado:tipo'

    // Pedido armado en la página del menú: trae su código y no pasa por la conversación.
    const webCode = p.kind === 'text' ? parseWebCode(text) : null
    if (!biz.botOn && !webCode) return 'ignorado:bot_apagado'
    if (webCode) {
        const { data: b } = await createAdminClient().from('businesses').select('name').eq('id', biz.businessId).maybeSingle()
        return handleWebOrder(createAdminClient(), { businessId: biz.businessId, businessName: (b?.name as string) || 'nuestro negocio', sessionKey: p.sessionKey, phone, code: webCode })
    }

    const key = `${biz.businessId}:${phone}`
    let q = queues.get(key)
    if (!q) {
        q = { key, businessId: biz.businessId, phone, sessionKey: p.sessionKey, buffer: [], timer: null, running: false, rerun: false, epoch: 0, lastInAt: 0, hits: [] }
        queues.set(key, q)
    }
    const now = Date.now()
    q.hits = q.hits.filter(t => now - t < 60_000)
    if (q.hits.length >= MAX_PER_MINUTE) return 'ignorado:demasiados'
    q.hits.push(now)

    q.buffer.push({ text, location, name: String(p.name || ''), fromAudio, failedAudio })
    q.lastInAt = p.kind === 'audio' ? arrivedAt : now // la espera de 5–8 s cuenta desde que llegó el audio, no desde que se transcribió
    q.epoch += 1 // interrumpe lo que el bot estuviera por mandar: el cliente escribió algo nuevo
    if (q.timer) clearTimeout(q.timer)
    q.timer = setTimeout(() => { void run(q!) }, DEBOUNCE_MS)
    return 'en_cola'
}

async function run(q: Queue) {
    q.timer = null
    if (q.running) { q.rerun = true; return }
    q.running = true
    try {
        await processTurn(q)
    } catch (e) {
        console.error('[wa-bot] error en el turno:', (e as Error).message)
    } finally {
        q.running = false
        if (q.rerun || q.buffer.length > 0) {
            q.rerun = false
            void run(q)
        } else if (!q.timer) {
            queues.delete(q.key)
        }
    }
}

type CustomerRow = { name: string | null; customer_addresses: SavedAddress[] | null }

/** Lo que el bot puede confirmar de un cliente registrado: su nombre y sus direcciones (la principal primero). */
export function knownCustomer(cust: CustomerRow): KnownCustomer {
    const addresses = sortAddresses(cust.customer_addresses).map(a => {
        const text = (a.address || '').trim()
        const point = coordsOf(a)
        const written = text === LOCATION_ONLY_ADDRESS ? '' : text.slice(0, 200)
        // Un enlace de mapa sin coordenadas viaja dentro de la referencia.
        const reference = [plainReference(a.reference), !point && a.map_url ? `Mapa: ${a.map_url}` : ''].filter(Boolean).join(' · ').slice(0, 300)
        return { address: written, reference, location: point }
    }).filter(a => a.address || a.location)
    return { name: String(cust.name || '').replace(/[^\p{L}\s.'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30), addresses: addresses.slice(0, 3) }
}

type ChatRow = { state: unknown; history: unknown; paused_until: string | null; last_in_at: string | null }

const hydrate = (raw: unknown): ChatState => ({ ...emptyState(), ...((raw && typeof raw === 'object') ? raw as Partial<ChatState> : {}) })
const hydrateHistory = (raw: unknown): HistoryMsg[] =>
    Array.isArray(raw) ? raw.filter((h): h is HistoryMsg => !!h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string').slice(-12) : []

async function processTurn(q: Queue) {
    const db = createAdminClient()
    const items = q.buffer.splice(0)
    if (items.length === 0) return
    const myEpoch = q.epoch
    const startedAt = q.lastInAt
    const now = new Date()

    // Ajustes frescos: si el dueño apagó el bot hace un momento, no contesta.
    const { data: srow } = await db.from('wa_settings').select('*').eq('business_id', q.businessId).maybeSingle()
    const settings = botSettingsFromRow(srow)
    if (!settings.enabled) return

    const { data: crow } = await db.from('wa_bot_chats').select('state, history, paused_until, last_in_at')
        .eq('business_id', q.businessId).eq('phone', q.phone).maybeSingle()
    const row = (crow || null) as ChatRow | null
    let state = hydrate(row?.state)
    let history = hydrateHistory(row?.history)
    let pausedUntil = row?.paused_until ? new Date(row.paused_until) : null

    const heard = items.filter(i => !i.failedAudio)
    const fromAudio = heard.some(i => i.fromAudio)
    const text = heard.map(i => i.text).filter(Boolean).join('\n').slice(0, fromAudio ? AUDIO_MAX_CHARS : 600)
    const location = [...heard].reverse().find(i => i.location)?.location || null
    const pushname = [...items].reverse().find(i => i.name)?.name || ''
    const userHistory = [fromAudio ? '[audio]' : '', text, location ? '[ubicación]' : ''].filter(Boolean).join(' ').slice(0, 320)

    const save = async (patch: { pausedUntil?: Date | null } = {}) => {
        if (patch.pausedUntil !== undefined) pausedUntil = patch.pausedUntil
        await db.from('wa_bot_chats').upsert({
            business_id: q.businessId,
            phone: q.phone,
            state,
            history: history.slice(-12),
            paused_until: pausedUntil ? pausedUntil.toISOString() : null,
            last_in_at: new Date(q.lastInAt || Date.now()).toISOString(),
            last_out_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
        }, { onConflict: 'business_id,phone' })
    }

    const gate = chatGate({ state, pausedUntil, lastInAt: row?.last_in_at ? new Date(row.last_in_at) : null, now })
    if (gate.action === 'reset') { state = emptyState(); history = []; pausedUntil = null }
    if (gate.action === 'paused') { await save(); log(q.phone.slice(-4), 'en pausa'); return }

    // Solo llegaron audios que no se pudieron escuchar: se le pide al cliente que lo repita o lo escriba (sin gastar IA).
    if (heard.length === 0) {
        const msg = audioFailedMessage(items.find(i => i.failedAudio)?.failedAudio || 'error')
        history.push({ role: 'user', content: '[audio sin texto]' }, { role: 'assistant', content: msg })
        await save()
        await sendParts(q, [msg], [msg], myEpoch, startedAt, [])
        return
    }

    // Topes de gasto: pasados, el bot se calla (no se gastan más tokens).
    const day = mxDay(now)
    if (state.day !== day) { state.day = day; state.dayCalls = 0 }
    if (state.dayCalls >= LIMITS.perPhonePerDay) { await save(); log(q.phone.slice(-4), 'tope diario del cliente'); return }
    const { data: usage } = await db.from('wa_bot_usage').select('calls').eq('business_id', q.businessId).eq('day', day).maybeSingle()
    if ((usage?.calls ?? 0) >= LIMITS.perBusinessPerDay) { await save(); log('tope diario del negocio'); return }

    const callModel = openAiModel()
    if (!callModel) { log('falta OPENAI_API_KEY'); return }

    const [menu, { data: biz }, { data: cust }] = await Promise.all([
        loadMenu(db, q.businessId, settings),
        db.from('businesses').select('name').eq('id', q.businessId).maybeSingle(),
        // ¿Ya es cliente? (se registra solo al guardar pedidos): se le confirma su nombre y su dirección en vez de preguntarlos.
        db.from('customers').select(`name, customer_addresses(${ADDRESS_COLUMNS})`).eq('business_id', q.businessId).eq('phone', q.phone).maybeSingle(),
    ])
    const known = cust ? knownCustomer(cust as unknown as CustomerRow) : null
    const businessName = (biz?.name as string) || 'nuestro negocio'

    const result = await runTurn({ businessName, settings, menu, state, history, input: { text, location, pushname, fromAudio, known }, callModel, now })
    log(q.phone.slice(-4), result.reason, `mensajes=${result.parts.length}`, `tokens=${result.tokens}`)
    if (result.aiCalls > 0) {
        void db.rpc('wa_bot_usage_add', { p_business_id: q.businessId, p_day: day, p_tokens: result.tokens })
    }

    const before = { state, history: [...history] }
    state = result.state
    state.dayCalls += result.aiCalls
    history.push({ role: 'user', content: userHistory })
    let parts = result.parts
    let historyParts = result.historyParts
    let pauseMinutes = result.pauseMinutes

    // El cliente confirmó: el pedido (o lo que agregó) se manda al punto de venta ANTES de contestarle.
    let submitted = false
    if (result.submit) {
        const r = await submitToPos(db, { businessId: q.businessId, phone: q.phone, state, submit: result.submit, menu })
        if (r.ok) {
            submitted = true
            state.waOrderId = r.waOrderId
            log(q.phone.slice(-4), result.submit.kind === 'create' ? 'solicitud enviada al POS' : r.accepted ? 'orden actualizada en el POS' : 'solicitud actualizada')
        } else {
            log(q.phone.slice(-4), 'no se pudo mandar al POS:', r.reason)
            const msg = result.submit.kind === 'update' && (r.reason === 'closed' || r.reason === 'rejected') ? cantChangeMessage() : submitFailedMessage()
            parts = [msg]; historyParts = [msg]; pauseMinutes = LIMITS.humanPauseMinutes
            state = { ...before.state, day, dayCalls: state.dayCalls }
        }
    }
    const pause = pauseMinutes > 0 ? new Date(now.getTime() + pauseMinutes * 60_000) : undefined

    if (parts.length === 0) { await save({ pausedUntil: pause }); return }

    const sent: HistoryMsg[] = []
    const complete = await sendParts(q, parts, historyParts, myEpoch, startedAt, sent)
    if (!complete && !submitted) {
        // Se interrumpió (el cliente escribió otra cosa o falló el envío): no se da por hecho nada de este turno,
        // salvo lo que de verdad llegó al cliente.
        const menuSent = sent.some(m => m.content.includes(MENU_MARK))
        state = { ...before.state, day, dayCalls: state.dayCalls, menuAt: menuSent ? new Date().toISOString() : before.state.menuAt }
        history = [...before.history, { role: 'user', content: userHistory }]
    }
    history.push(...sent)
    await save({ pausedUntil: complete ? pause : undefined })
}

/** Manda los mensajes uno por uno: «escribiendo…», espera de 5–8 s y envío. Se corta si el cliente escribe algo nuevo. */
async function sendParts(q: Queue, parts: string[], historyParts: string[], myEpoch: number, startedAt: number, sent: HistoryMsg[]): Promise<boolean> {
    for (let i = 0; i < parts.length; i++) {
        if (q.epoch !== myEpoch) return false
        void botSendTyping(q.sessionKey, toWhatsApp(q.phone)).catch(() => undefined)
        const wait = i === 0 ? Math.max(1_500, rand(PACE_MS) - (Date.now() - startedAt)) : rand(PACE_MS)
        for (let w = 0; w < wait; w += SLICE_MS) {
            if (q.epoch !== myEpoch) return false
            await sleep(Math.min(SLICE_MS, wait - w))
        }
        if (q.epoch !== myEpoch) return false
        try {
            await botSendMessage(q.sessionKey, toWhatsApp(q.phone), parts[i])
        } catch (e) {
            console.error('[wa-bot] no pude enviar:', (e as Error).message)
            return false
        }
        sent.push({ role: 'assistant', content: historyParts[i] })
    }
    return true
}
