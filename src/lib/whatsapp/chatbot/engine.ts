// Un turno del bot: recibe lo que escribió el cliente, le pregunta a la IA con un formato fijo, VALIDA todo lo que
// devuelve y decide qué se manda. La IA propone; este archivo manda. Es puro (la llamada a OpenAI se inyecta),
// así que se prueba sin red y lo usa igual el bot real y el probador de Ajustes.
import { LIMITS, checkReply, norm } from './guard'
import { buildSchema, buildSystemPrompt, type ModelOutput } from './prompt'
import {
    CONFIRM_ASK, CONFIRM_ASK_UPDATE, FALLBACK_REPLY, closedMessages, asksIngredients, cantChangeMessage, closingMessage, humanMessage, ingredientQuestion, missingFields, noServiceMessage,
    bigOrderMessage, menuAlreadySent, nextQuestion, noDeliveryMessage, noPickupMessage, offTopicMessage, asksEta, asksWhere, etaMessage, openPoints, orderHash, pendingIngredientItems, pendingProposal, pickupAvailable, pointsInfo, proposalQuestion, renderLlevas, orderTotals, totalMessage, renderMenu, renderSummary, updatedMessage, upsellQuestion, welcomeFallback,
} from './render'
import { mxDate, scheduleStatus, scheduleSummary, timeLabel } from './schedule'
import type { BotSettings, ChatState, HistoryMsg, IngredientAnswer, KnownAddress, Menu, ModelCall, ModelMessage, OrderItem, TurnInput, TurnResult } from './types'

const MAX_HISTORY = 8
const MAX_LINE_QTY = 30
const MAX_TOTAL_QTY = 60
export const MENU_MARK = '[menú enviado al cliente]'
const SUMMARY_MARK = '[resumen del pedido enviado al cliente]'

export const cleanName = (s: string) =>
    s.replace(/[^\p{L}\s.'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30)
const cleanNotes = (s: string) => s.replace(/[^\p{L}\p{N}\s,.'-]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 60)
const cleanAddress = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 200)

/** ¿La «dirección» que anotó la IA es la guardada repetida? (con o sin su referencia) */
const isSavedAddress = (text: string, a: KnownAddress | undefined) => {
    const t = norm(text).replace(/[^a-z0-9]+/g, ' ').trim()
    const flat = (s: string) => norm(s).replace(/[^a-z0-9]+/g, ' ').trim()
    return !!a?.address && !!t && (t === flat(a.address) || t === flat(`${a.address} ${a.reference}`) || t === flat(`${a.address} referencia ${a.reference}`))
}

/** El pedido va a la dirección guardada: con su referencia y su punto del mapa. */
function applySaved(state: ChatState, a: KnownAddress) {
    state.address = cleanAddress(a.address)
    state.reference = a.reference.slice(0, 300)
    state.location = a.location ? { ...a.location, label: '' } : null
    state.addressSaved = true
}

const silent = (state: ChatState, reason: string, extra: Partial<TurnResult> = {}): TurnResult =>
    ({ parts: [], historyParts: [], state, pauseMinutes: 0, reason, tokens: 0, aiCalls: 0, ...extra })

type Change = ModelOutput['order']['changes'][number]

/** Palabras con las que el cliente pide QUITAR o REEMPLAZAR algo. Sin ellas, la IA no puede borrar nada del pedido. */
const REMOVE_WORDS = /(quit|elimin|borr|cancel|ya no|mejor no|no quiero|olvid|cambia|cambio|en lugar|en vez|mejor |solo |solamente|nada mas)/

/**
 * Aplica los CAMBIOS que entendió la IA sobre el pedido que ya hay. La IA nunca manda el pedido completo:
 * lo que el cliente no mencionó se queda igual. Quitar o bajar algo solo procede si el cliente lo pidió con palabras.
 */
function applyChanges(prev: OrderItem[], changes: Change[], menu: Menu, customerText: string): { items: OrderItem[]; overLimit: boolean } {
    const mayRemove = REMOVE_WORDS.test(norm(customerText))
    const lines: OrderItem[] = prev.map(i => ({ ...i }))
    let overLimit = false
    for (const ch of Array.isArray(changes) ? changes : []) {
        const p = menu.byCode.get(ch.code)
        if (!p) continue
        const qty = Math.round(Number(ch.quantity) || 0)
        const notes = cleanNotes(ch.notes || '')
        const same = lines.filter(l => l.productId === p.id)
        if (ch.action === 'add' || (ch.action === 'set' && same.length === 0)) {
            const q = Math.max(1, qty)
            const line = lines.find(l => l.productId === p.id && l.notes === notes)
            if (q > MAX_LINE_QTY || (line && line.quantity + q > MAX_LINE_QTY)) { overLimit = true; continue }
            if (line) line.quantity += q
            else lines.push({ productId: p.id, quantity: q, notes, ing: '' })
        } else if (ch.action === 'set') {
            const q = Math.max(1, qty)
            if (q > MAX_LINE_QTY) { overLimit = true; continue }
            const line = same.find(l => l.notes === notes) || same[0]
            line.quantity = q
        } else if (ch.action === 'note') {
            const line = same.length === 1 ? same[0] : same.find(l => !l.notes)
            if (line && notes) { line.notes = notes; line.ing = '' }
        } else if (ch.action === 'remove') {
            if (!mayRemove) continue
            const target = same.find(l => l.notes === notes) || same[0]
            if (qty > 0 && target.quantity > qty) target.quantity -= qty
            else if (qty > 0) lines.splice(lines.indexOf(target), 1)
            else for (const l of same) lines.splice(lines.indexOf(l), 1)
        }
    }
    // Líneas iguales se juntan (mismo producto y nota).
    const merged = new Map<string, OrderItem>()
    for (const l of lines) {
        const key = `${l.productId}|${l.notes}`
        const cur = merged.get(key)
        if (cur) { cur.quantity += l.quantity; cur.ing = cur.ing || l.ing } else merged.set(key, { ...l })
    }
    const items = [...merged.values()]
    if (items.some(i => i.quantity > MAX_LINE_QTY) || items.reduce((s, i) => s + i.quantity, 0) > MAX_TOTAL_QTY) overLimit = true
    return { items, overLimit }
}

/** Separa la pregunta final de un mensaje: «Hola, bienvenido. ¿Qué se te antoja?» → saludo + pregunta. */
function splitQuestion(text: string): { lead: string; question: string } {
    const i = text.lastIndexOf('¿')
    if (i < 0 || !text.includes('?', i)) return { lead: text.trim(), question: '' }
    const question = text.slice(i).trim().replace(/^¿(.)/, (_m, c: string) => `¿${c.toUpperCase()}`)
    return { lead: text.slice(0, i).trim().replace(/[,;:]$/, '').trim(), question }
}

const lineKey = (i: Pick<OrderItem, 'productId' | 'notes'>) => `${i.productId}|${i.notes}`

/** Lo que el cliente agregó (o quitó) respecto a lo que ya se mandó al local. */
export function diffItems(now: OrderItem[], sent: OrderItem[]): { added: OrderItem[]; removed: boolean } {
    const have = new Map<string, number>()
    for (const i of sent) have.set(lineKey(i), (have.get(lineKey(i)) || 0) + i.quantity)
    const cur = new Map<string, OrderItem>()
    for (const i of now) {
        const k = lineKey(i)
        const c = cur.get(k)
        cur.set(k, c ? { ...c, quantity: c.quantity + i.quantity } : { ...i })
    }
    const added: OrderItem[] = []
    for (const [k, i] of cur) {
        const extra = i.quantity - (have.get(k) || 0)
        if (extra > 0) added.push({ ...i, quantity: extra })
    }
    const removed = [...have].some(([k, q]) => (cur.get(k)?.quantity || 0) < q)
    return { added, removed }
}

const INGREDIENT_WORDS = /\b(todo|todos|toda|completa|completo|ingrediente\w*|sin|normal|asi|asi como|asi mero)\b/

function parseOutput(content: string): ModelOutput | null {
    try {
        const o = JSON.parse(content) as ModelOutput
        if (!o || typeof o !== 'object' || !Array.isArray(o.replies) || !o.order || !Array.isArray(o.order.changes)) return null
        return o
    } catch {
        return null
    }
}

export async function runTurn(args: {
    businessName: string
    settings: BotSettings
    menu: Menu
    state: ChatState
    history: HistoryMsg[]
    input: TurnInput
    callModel: ModelCall
    now?: Date
}): Promise<TurnResult> {
    const { businessName, menu, history, input, callModel } = args
    // Si hay puntos para recoger y hoy todos están cerrados, recoger no se ofrece.
    const settings: BotSettings = { ...args.settings, pickup: pickupAvailable(args.settings) }
    const now = args.now || new Date()
    const state: ChatState = JSON.parse(JSON.stringify(args.state))
    const prevStage = state.stage
    const prevHash = state.summaryHash
    const priorUpsellAsked = state.upsellAsked
    const prevItemsHash = orderHash(state)
    // Con el pedido ya en el local solo se pueden AGREGAR productos: lo demás (dirección, nombre, pago) no cambia por aquí.
    const hasSent = state.sentItems.length > 0
    const frozen = { serviceType: state.serviceType, address: state.address, reference: state.reference, addressSaved: state.addressSaved, location: state.location, customerName: state.customerName, pay: { ...state.pay } }
    const prevItems: OrderItem[] = JSON.parse(JSON.stringify(state.items))

    if (menu.available.length === 0) return silent(state, 'sin_menu', { parts: [noServiceMessage(businessName)], historyParts: [noServiceMessage(businessName)] })

    // Fuera de horario: aviso fijo (sin IA, sin tomar pedidos nuevos). Quien ya tiene un pedido en el local sigue
    // pudiendo agregarle cosas o preguntar por él.
    const sched = scheduleStatus(settings.schedule, now)
    if ((sched.kind === 'closed' || sched.kind === 'never') && !hasSent && !state.waOrderId && state.stage !== 'confirmed') {
        const today = mxDate(now)
        if (state.closedDay !== today) { state.closedDay = today; state.closedNotices = 0 }
        if (state.closedNotices >= 3) return silent(state, 'cerrado_silencio')
        const msgs = closedMessages(businessName, sched.kind === 'closed' ? { when: sched.whenLabel, closesLabel: timeLabel(sched.closesAt) } : null, state.closedNotices)
        state.closedNotices += 1
        return silent(state, 'cerrado', { parts: msgs, historyParts: msgs })
    }

    if (input.location) {
        // Manda su ubicación: ya no aplica la dirección guardada (ni su referencia).
        if (state.addressSaved && state.sentItems.length === 0) { state.address = ''; state.reference = ''; state.addressSaved = false }
        state.location = input.location
    }

    const userText = [
        input.text,
        input.location ? '[El cliente envió su ubicación]' : '',
    ].filter(Boolean).join('\n')
    const pushname = input.pushname.replace(/[^\p{L}\s]/gu, '').trim().slice(0, 25)
    const audioNote = input.fromAudio ? '(El cliente mandó un AUDIO; esto es la transcripción y puede traer errores de pronunciación: interprétala con sentido común, sin inventar productos ni cantidades que no se escuchen)\n' : ''
    const userMessage = `${audioNote}${pushname ? `(Nombre del perfil de WhatsApp: ${pushname})\n` : ''}Cliente: ${userText}`

    const schema = buildSchema(menu)
    const known = input.known || null
    const system = buildSystemPrompt({ businessName, settings, menu, state, known, now })
    const base: ModelMessage[] = [
        { role: 'system', content: system },
        ...history.slice(-MAX_HISTORY).map((h): ModelMessage => ({ role: h.role, content: h.content })),
        { role: 'user', content: userMessage },
    ]

    // ── Pregunta a la IA (máx. 2 intentos si lo que devuelve no pasa la revisión) ──
    let out: ModelOutput | null = null
    let tokens = 0
    let calls = 0
    let problem = ''
    for (let attempt = 0; attempt < 2 && !out; attempt++) {
        const messages = attempt === 0 ? base : [...base, { role: 'system' as const, content: `CORRECCIÓN: tu respuesta anterior no se pudo usar (${problem}). Responde de nuevo con el JSON, sin precios ni montos, sin enlaces y sin hablar de ti como IA.` }]
        let res: { content: string; tokens: number }
        try {
            calls += 1
            res = await callModel(messages, schema)
        } catch {
            problem = 'error de la IA'
            break
        }
        tokens += res.tokens
        const parsed = parseOutput(res.content)
        if (!parsed) { problem = 'formato inválido'; continue }
        const bad = parsed.replies.map(r => checkReply(String(r), input.text, `${settings.notes} ${settings.schedule.enabled ? scheduleSummary(settings.schedule) : ''}`)).find(Boolean)
        if (bad) { problem = bad; continue }
        out = parsed
    }

    if (!out) {
        // La IA falló o no respetó las reglas dos veces: nunca se manda su texto. Primer contacto: bienvenida fija; después, silencio.
        if (!state.greeted) {
            state.greeted = true
            const msg = welcomeFallback(businessName)
            return { parts: [msg], historyParts: [msg], state, pauseMinutes: 0, reason: `ia_fallo:${problem}`, tokens, aiCalls: calls }
        }
        return silent(state, `ia_fallo:${problem}`, { tokens, aiCalls: calls })
    }

    const done = (parts: string[], historyParts: string[], reason: string, extra: Partial<TurnResult> = {}): TurnResult =>
        ({ parts, historyParts, state, pauseMinutes: 0, reason, tokens, aiCalls: calls, ...extra })

    // ── Intents que se resuelven SIN usar el texto de la IA ──
    if (out.intent === 'abuse') return done([], [], 'abuse')

    // «¿Cuánto es?» sin nada en el pedido no es una pregunta del total (puede ser una cuenta o un tema ajeno): se trata como fuera de tema.
    if (out.intent === 'total_question' && state.items.length === 0 && !out.order.changes.some(c => c.action === 'add')) out.intent = 'off_topic'

    if (out.intent === 'off_topic') {
        state.offtopicStreak += 1
        if (state.offtopicStreak >= 3) return done([], [], 'off_topic_pausa', { pauseMinutes: LIMITS.offTopicPauseMinutes })
        if (state.offtopicStreak === 2) return done([], [], 'off_topic_silencio')
        const msg = offTopicMessage(businessName)
        return done([msg], [msg], 'off_topic')
    }
    state.offtopicStreak = 0

    if (out.intent === 'human_request') {
        const msg = humanMessage()
        return done([msg], [msg], 'human', { pauseMinutes: LIMITS.humanPauseMinutes })
    }

    // ── Aplicar lo que la IA entendió del pedido (todo validado contra el menú y los ajustes) ──
    const itemsBefore = JSON.stringify(state.items)
    const merged = applyChanges(state.items, out.order.changes, menu, input.text)
    if (merged.overLimit) {
        // Pedido enorme: no se anota nada de esta petición y lo ve una persona (el texto de la IA podría decir otra cantidad).
        const msg = bigOrderMessage()
        return done([msg], [msg], 'pedido_grande', { pauseMinutes: LIMITS.humanPauseMinutes })
    }
    state.items = merged.items

    // ── Ingredientes: ¿con todo o sin alguno? ──
    // «Contestada» solo si la IA lo marca Y el cliente habló de eso (o ya se le había preguntado): así no se da por hecho.
    const customerAnswered = out.ingredients !== 'unanswered' && (state.ingAsked || INGREDIENT_WORDS.test(norm(input.text)))
    for (const it of state.items) {
        if (it.ing || !asksIngredients(it.productId, menu, settings)) continue
        if (/\bsin\b/.test(it.notes)) it.ing = 'custom'
        else if (customerAnswered) it.ing = (it.notes ? 'custom' : 'all') as IngredientAnswer
    }
    if (pendingIngredientItems(state, menu, settings).length === 0) state.ingAsked = false

    // ── Pedido que ya está en el local: solo se aceptan productos nuevos ──
    if (hasSent && (prevStage === 'confirmed' || state.amending)) {
        const diff = diffItems(state.items, state.sentItems)
        if (diff.removed || ['delivery_info', 'payment_info'].includes(out.intent)) {
            state.items = prevItems
            const msg = cantChangeMessage()
            return done([msg], [msg], 'cambio_no_permitido', { pauseMinutes: LIMITS.humanPauseMinutes })
        }
        state.amending = diff.added.length > 0
        if (prevStage === 'confirmed') state.stage = state.amending ? 'chatting' : 'confirmed'
        else if (!state.amending) state.stage = 'confirmed'
    }
    const itemsChanged = JSON.stringify(state.items) !== itemsBefore

    const service = out.order.service_type
    // Si el cliente pide domicilio y está apagado, se le dice claro (la IA a veces lo toma como «para llevar» y no avisa).
    const askedDelivery = !settings.delivery && /domicilio|a mi casa|mi casa|a mi (oficina|trabajo)|repartidor|reparto/.test(norm(input.text))
    const notice = (service === 'delivery' || askedDelivery) && !settings.delivery ? noDeliveryMessage(settings.pickup)
        : service === 'pickup' && !settings.pickup ? noPickupMessage() : ''
    if ((service === 'delivery' && settings.delivery) || (service === 'pickup' && settings.pickup)) state.serviceType = service
    let addr = cleanAddress(out.order.address || '')
    const saved = known?.addresses[0]
    const echoesSaved = !!saved && isSavedAddress(addr, saved) && (state.proposal === 'address' || state.addressSaved)
    if (echoesSaved) {
        if (state.proposal === 'address') applySaved(state, saved)
        addr = ''
    } else if (addr) {
        // Otra dirección: la referencia y el punto del mapa guardados eran de la anterior.
        if (state.addressSaved) { state.reference = ''; state.location = input.location; state.addressSaved = false }
        state.address = addr
    }
    let name = cleanName(out.order.customer_name || '')
    // La IA no puede «adivinar» el nombre guardado del cliente: solo vale si él lo dijo o si aceptó la propuesta.
    if (name && known?.name && norm(name) === norm(known.name) && state.proposal !== 'name' && !norm(input.text).includes(norm(known.name.split(' ')[0] || '#'))) name = ''
    if (name) state.customerName = name
    if (out.order.pay_kind === 'exact') state.pay = { kind: 'exact', amount: 0 }
    else if (out.order.pay_kind === 'amount' && out.order.pay_amount > 0 && out.order.pay_amount <= 100000) {
        state.pay = { kind: 'amount', amount: Math.round(out.order.pay_amount * 100) / 100 }
    }
    if (out.asked_anything_else) state.upsellAsked = true
    if (hasSent) {
        state.serviceType = frozen.serviceType; state.address = frozen.address; state.location = frozen.location
        state.reference = frozen.reference; state.addressSaved = frozen.addressSaved
        state.customerName = frozen.customerName; state.pay = frozen.pay
        state.upsellAsked = true
    }

    // Cliente registrado: lo que se le propuso confirmar (su dirección o su nombre guardados).
    if (state.proposal === 'address' && !hasSent) {
        if (!echoesSaved && !addr && !input.location && out.accepts_proposal && saved) applySaved(state, saved)
        state.proposal = ''
    } else if (state.proposal === 'name' && !hasSent) {
        if (!name && out.accepts_proposal && known?.name) state.customerName = cleanName(known.name)
        state.proposal = ''
    }

    const hash = orderHash(state)
    const missing = missingFields(state, settings, menu)
    const changed = hash !== prevItemsHash
    if (prevStage === 'awaiting_confirmation' && hash !== prevHash) state.stage = 'chatting'

    // ── «¿Cuánto sería?»: solo se le dice el total y se sigue con lo que toca (nunca el menú) ──
    if (out.intent === 'total_question') {
        if (state.items.length === 0) {
            const msg = 'Todavía no llevas nada anotado. ¿Qué se te antoja?'
            return done([msg], [msg], 'total_vacio')
        }
        const { total } = orderTotals(state, menu)
        const tp: string[] = [totalMessage(total)]
        const th: string[] = [tp[0]]
        const push = (text: string, hist = text) => { tp.push(text); th.push(hist) }
        if (state.stage === 'awaiting_confirmation') push(state.amending ? CONFIRM_ASK_UPDATE : CONFIRM_ASK)
        else if (state.stage === 'chatting') {
            const ingQ = ingredientQuestion(state, menu, settings)
            if (ingQ) { state.ingAsked = true; push(ingQ) }
            else if (settings.upsell && !state.upsellAsked) { state.upsellAsked = true; push(upsellQuestion(true)) }
            else {
                const kind = pendingProposal(state, settings, menu, known)
                const q = nextQuestion(state, settings, menu, known)
                if (q) {
                    if (kind && known) { state.proposal = kind; if (kind === 'address') state.proposedAddr = true; else state.proposedName = true }
                    push(q)
                } else if (missing.length === 0 && state.items.length > 0) {
                    state.stage = 'awaiting_confirmation'
                    state.summaryHash = hash
                    push(renderSummary(state, menu, openPoints(settings)), SUMMARY_MARK)
                    push(state.amending ? CONFIRM_ASK_UPDATE : CONFIRM_ASK)
                }
            }
        }
        state.greeted = true
        return done(tp, th, 'total')
    }

    // ── Cliente confirma el resumen que ya vio ──
    if (out.customer_confirmed && prevStage === 'awaiting_confirmation' && hash === prevHash && !changed) {
        const isUpdate = state.amending && hasSent
        const added = diffItems(state.items, state.sentItems).added
        state.stage = 'confirmed'
        state.confirmedAt = now.toISOString()
        state.amending = false
        state.upsellAsked = true
        state.sentItems = JSON.parse(JSON.stringify(state.items))
        const msg = isUpdate ? updatedMessage() : closingMessage(state.customerName, state.serviceType, state)
        return done([msg], [msg], isUpdate ? 'pedido_actualizado' : 'pedido_confirmado', {
            submit: isUpdate ? { kind: 'update', items: added } : { kind: 'create', items: JSON.parse(JSON.stringify(state.items)) },
        })
    }

    // ── Ya está todo: se manda el resumen para que lo confirme ──
    const upsellDone = !settings.upsell || priorUpsellAsked
    // La IA no siempre marca «listo»: si ya no falta nada y el cliente solo estaba dando datos del pedido, se manda el resumen.
    const givingData = ['order_update', 'delivery_info', 'payment_info', 'anything_else_answer'].includes(out.intent)
    // Si el cliente agregó cosas a un pedido que ya está en cola, el resumen sale solo (sin esperar a que la IA lo marque).
    if ((out.ready_to_confirm || givingData || state.amending) && missing.length === 0 && upsellDone && state.items.length > 0 && state.stage === 'chatting') {
        state.stage = 'awaiting_confirmation'
        state.summaryHash = hash
        state.greeted = true
        const intro = state.amending ? '¡Va! Así queda tu pedido con lo que agregaste:' : '¡Perfecto! Revisa que todo esté bien:'
        const ask = state.amending ? CONFIRM_ASK_UPDATE : CONFIRM_ASK
        const summary = renderSummary(state, menu, openPoints(settings))
        return done([intro, summary, ask], [intro, SUMMARY_MARK, ask], 'resumen')
    }

    // ── Conversación normal: el texto lo escribió la IA (ya revisado), el menú lo arma el servidor ──
    // Si el pedido acaba de crecer no se manda el menú completo: tampoco se dice «aquí te dejo el menú».
    const orderGrewWithMenu = itemsChanged && out.show_menu === 'full'
    const replies = out.replies.map(r => String(r).trim()).filter(Boolean).filter(r => !(orderGrewWithMenu && /men[uú]/i.test(r))).slice(0, 3)

    // Cuando el pedido cambió, lo que se le confirma al cliente lo escribe el servidor con lo que de verdad quedó anotado
    // (no lo que la IA diga que anotó). Solo se conservan sus avisos de «hoy no tenemos…».
    // Se conservan sus respuestas a lo que el cliente preguntó (hay servicio, dónde recoger, «hoy no tenemos…»), pero no sus
    // confirmaciones del pedido («anoté», «actualizo tu pedido a…»): esas pueden no coincidir con lo que de verdad quedó.
    const ACK_LIKE = /(anot|actualiz|agreg|a(ñ|n)ad|llevas|perfecto,? (una|un|\d)|listo,? (una|un|\d))/
    // Si pregunta dónde recoger / dónde están, el servidor lo dice con los puntos abiertos (la IA a veces lo omite).
    const pts = openPoints(settings)
    const mentionsPoint = (t: string) => pts.some(p => norm(t).includes(norm(p.name)))
    const whereInfo = pts.length > 0 && asksWhere(norm(input.text)) ? pointsInfo(pts) : null
    // Cuando pregunta dónde, esa respuesta la da el servidor tal cual la escribió el dueño: se descarta la versión de la IA.
    // Lo mismo con «¿cuánto tarda?»: el tiempo lo escribe el dueño en Ajustes (20 a 25 minutos por defecto).
    const etaInfo = asksEta(norm(input.text)) ? etaMessage(settings.eta) : null
    const answers = [
        ...replies.filter(r => !r.includes('?') && !ACK_LIKE.test(norm(r)) && !(whereInfo && mentionsPoint(r)) && !(etaInfo && /minuto/.test(norm(r)))).slice(0, 2),
        ...(whereInfo ? [whereInfo] : []), ...(etaInfo ? [etaInfo] : []),
    ]
    const llevas = itemsChanged && state.items.length > 0 ? [...answers, renderLlevas(state, menu)] : null

    // Ingredientes: la pregunta la pone el servidor (con la lista del dueño), una vez; si el cliente contesta otra cosa, se retoma abajo.
    const ingQ = ingredientQuestion(state, menu, settings)
    if (ingQ && !state.ingAsked && state.stage === 'chatting') {
        state.ingAsked = true
        state.greeted = true
        const ack = replies.find(r => !r.includes('?'))
        const ingParts = [...(llevas || (ack ? [ack] : [])), ingQ, ...(notice ? [notice] : [])]
        return done(ingParts, ingParts, 'ok:ingredientes')
    }

    // «¿Algo más?»: la pregunta la pone el servidor (la IA no siempre se acuerda), una sola vez por pedido.
    if (settings.upsell && !priorUpsellAsked && state.items.length > 0 && state.stage === 'chatting') {
        state.upsellAsked = true
        state.greeted = true
        const modelAsked = out.asked_anything_else && /(algo m[aá]s|agregar|a[nñ]adir)/i.test(replies.join(' '))
        if (!modelAsked) {
            const ack = llevas ? 'x' : replies.find(r => !r.includes('?'))
            const q = upsellQuestion(!!ack)
            const upParts = [...(llevas || (ack ? [ack] : [])), q, ...(notice ? [notice] : [])]
            return done(upParts, upParts, 'ok:upsell')
        }
    }
    const parts: string[] = []
    const historyParts: string[] = []

    // El menú se repite si pasaron más de 10 min (aunque el historial diga que ya se mandó) o si el cliente saluda / lo pide.
    const menuAgeMs = state.menuAt ? now.getTime() - Date.parse(state.menuAt) : Infinity
    const menuJustSent = menuAgeMs < 90_000
    const menuRecent = menuAgeMs < 10 * 60_000
    const orderGrew = itemsChanged && out.show_menu === 'full'
    const asksMenu = out.intent === 'menu_question' || out.intent === 'greeting'
    const wantsMenu = out.show_menu !== 'none' && !orderGrew && !(itemsChanged && out.show_menu === 'full') && !menuJustSent && (!menuRecent || asksMenu || out.show_menu === 'category')
    const menuParts = wantsMenu ? renderMenu(menu, businessName, out.show_menu === 'category' ? out.menu_category : null) : []

    // El cliente pidió el menú justo después de recibirlo (escribió mientras llegaba): no se repite.
    if (menuJustSent && out.intent === 'menu_question') {
        const rest = replies.filter(r => !/men[uú]/i.test(r))
        replies.length = 0
        replies.push(...(rest.length ? rest : [menuAlreadySent()]))
    }

    if (llevas && menuParts.length === 0) replies.splice(0, replies.length, ...llevas, ...replies.filter(r => r.includes('?')))

    if (replies.length === 0 && menuParts.length === 0) {
        const msg = missing.length && state.items.length > 0 ? `Para seguir con tu pedido, ¿me dices ${missing[0]}?` : FALLBACK_REPLY
        parts.push(msg); historyParts.push(msg)
    } else if (menuParts.length > 0) {
        // Un solo mensaje con el saludo y el menú; después, otro con lo útil (indicaciones del dueño) y la pregunta.
        const first = splitQuestion(replies[0] || '')
        let tail = replies.slice(1).join(' ').trim()
        if (out.intent === 'greeting' && !tail && settings.notes.trim()) tail = settings.notes.trim().slice(0, 300)
        const question = tail.includes('?') ? '' : first.question || (asksMenu ? '¿Qué se te antoja?' : '')
        const second = [tail, question].filter(Boolean).join(' ')
        const lead = first.lead || (out.intent === 'greeting' ? `¡Hola! Bienvenido a *${businessName}*` : '')
        parts.push(lead ? `${lead}

${menuParts[0]}` : menuParts[0], ...menuParts.slice(1), ...(second ? [second] : []))
        historyParts.push(`${lead}
${MENU_MARK}`.trim(), ...menuParts.slice(1).map(() => MENU_MARK), ...(second ? [second] : []))
        state.menuAt = now.toISOString()
    } else {
        parts.push(...replies); historyParts.push(...replies)
    }
    // Acaba de elegir «para recoger»: el servidor le dice en qué punto(s) se recoge hoy (antes de la pregunta que siga).
    if (frozen.serviceType !== 'pickup' && state.serviceType === 'pickup' && pts.length > 0 && !whereInfo) {
        const at = parts.findIndex(p => p.includes('?'))
        const idx = at === -1 ? parts.length : at
        parts.splice(idx, 0, pointsInfo(pts)); historyParts.splice(Math.min(idx, historyParts.length), 0, pointsInfo(pts))
    }
    if (whereInfo && !llevas) { parts.push(whereInfo); historyParts.push(whereInfo) }
    if (etaInfo && !llevas && !parts.some(p => /minuto/.test(norm(p)))) { parts.push(etaInfo); historyParts.push(etaInfo) }
    if (notice) { parts.push(notice); historyParts.push(notice) }
    // Si la IA solo comentó y no hizo la pregunta que sigue, la pone el servidor (así el pedido no se estanca).
    if (givingData && state.stage === 'chatting' && (!settings.upsell || state.upsellAsked)) {
        const kind = pendingProposal(state, settings, menu, known)
        if (kind && known) {
            // Cliente registrado: se quita la pregunta que haya escrito la IA y se le confirma lo que ya tenemos guardado.
            if (parts.length === historyParts.length) {
                for (let i = parts.length - 1; i >= 0; i--) if (parts[i].includes('?')) { parts.splice(i, 1); historyParts.splice(i, 1) }
            }
            const q = proposalQuestion(kind, known)
            parts.push(q); historyParts.push(q)
            state.proposal = kind
            if (kind === 'address') state.proposedAddr = true; else state.proposedName = true
        } else if (!parts.some(p => p.includes('?'))) {
            const q = nextQuestion(state, settings, menu, known)
            if (q) { parts.push(q); historyParts.push(q) }
        }
    }
    state.greeted = true
    return done(parts, historyParts, `ok:${out.intent}`)
}

/** Reglas de ciclo de vida del chat, antes de pedirle nada a la IA. */
export function chatGate(args: { state: ChatState; pausedUntil: Date | null; lastInAt: Date | null; now: Date }):
    { action: 'reset' | 'paused' | 'go'; } {
    const { state, pausedUntil, lastInAt, now } = args
    if (lastInAt && now.getTime() - lastInAt.getTime() > LIMITS.resetAfterHours * 3600_000) return { action: 'reset' }
    if (pausedUntil && pausedUntil.getTime() > now.getTime()) return { action: 'paused' }
    if (state.stage === 'confirmed' && state.confirmedAt) {
        const mins = (now.getTime() - new Date(state.confirmedAt).getTime()) / 60_000
        return { action: mins < LIMITS.afterConfirmMinutes ? 'go' : 'reset' }
    }
    return { action: 'go' }
}

