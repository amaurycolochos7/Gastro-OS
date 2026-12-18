// Tipos del bot conversacional de WhatsApp. Sin imports del servidor: se usan también en la pantalla de ajustes.
import { DEFAULT_SCHEDULE, parseSchedule, type BotSchedule } from './schedule'

/** Un lugar donde el cliente puede recoger su pedido (p. ej. una combi en el centro). */
export type PickupPoint = { id: string; name: string; description: string; open: boolean }

/** Lo que el bot dice si le preguntan cuánto tarda el pedido. */
export const DEFAULT_ETA = '20 a 25 minutos'

export type BotSettings = {
    enabled: boolean
    delivery: boolean
    pickup: boolean
    askChange: boolean
    upsell: boolean
    notes: string
    offProductIds: string[]
    offCategoryIds: string[]
    /** Ingredientes que lleva «todo» (separados por coma). Vacío = el bot no pregunta por ingredientes. */
    ingredients: string
    /** Categorías cuyos productos llevan esos ingredientes (p. ej. Hamburguesas). */
    ingredientCategoryIds: string[]
    /** Lugares para recoger (vacío = un solo local). Solo los abiertos hoy se ofrecen. */
    pickupPoints: PickupPoint[]
    /** Tiempo estimado que el bot puede decir si le preguntan. */
    eta: string
    /** Horario de atención (hora de México). Fuera de horario el bot avisa que no hay servicio y a qué hora abre. */
    schedule: BotSchedule
}

export const DEFAULT_BOT_SETTINGS: BotSettings = {
    enabled: false, delivery: true, pickup: true, askChange: true, upsell: true, notes: '', offProductIds: [], offCategoryIds: [],
    ingredients: '', ingredientCategoryIds: [], pickupPoints: [], eta: DEFAULT_ETA, schedule: { ...DEFAULT_SCHEDULE },
}

/** Lee los puntos de recoger de la base con cuidado: lo que no tenga forma válida se ignora. */
export function parsePickupPoints(v: unknown): PickupPoint[] {
    if (!Array.isArray(v)) return []
    const out: PickupPoint[] = []
    for (const raw of v.slice(0, 6)) {
        if (!raw || typeof raw !== 'object') continue
        const r = raw as Record<string, unknown>
        const name = typeof r.name === 'string' ? r.name.replace(/\s+/g, ' ').trim().slice(0, 40) : ''
        if (!name) continue
        const id = typeof r.id === 'string' && /^[a-z0-9-]{1,40}$/.test(r.id) ? r.id : `p${out.length + 1}`
        if (out.some(p => p.id === id)) continue
        out.push({ id, name, description: typeof r.description === 'string' ? r.description.replace(/\s+/g, ' ').trim().slice(0, 160) : '', open: r.open !== false })
    }
    return out
}

/** Fila de wa_settings → ajustes del bot. */
export function botSettingsFromRow(row: Record<string, unknown> | null | undefined): BotSettings {
    const r = row || {}
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
    return {
        enabled: r.bot_enabled === true,
        delivery: r.bot_delivery !== false,
        pickup: r.bot_pickup !== false,
        askChange: r.bot_ask_change !== false,
        upsell: r.bot_upsell !== false,
        notes: typeof r.bot_notes === 'string' ? r.bot_notes : '',
        offProductIds: ids(r.bot_off_product_ids),
        offCategoryIds: ids(r.bot_off_category_ids),
        ingredients: typeof r.bot_ingredients === 'string' ? r.bot_ingredients : '',
        ingredientCategoryIds: ids(r.bot_ingredient_category_ids),
        pickupPoints: parsePickupPoints(r.bot_pickup_points),
        eta: typeof r.bot_eta === 'string' && r.bot_eta.trim() ? r.bot_eta.trim().slice(0, 60) : DEFAULT_ETA,
        schedule: parseSchedule(r.bot_schedule),
    }
}

export type MenuProduct = {
    id: string
    /** Código corto que ve la IA (P1, P2…): menos texto y nada de UUID. */
    code: string
    name: string
    price: number
    description: string
    categoryName: string
    categoryCode: string
}

export type MenuCategory = { code: string; id: string | null; name: string; products: MenuProduct[] }

export type Menu = {
    /** Solo lo que HOY se ofrece, agrupado por categoría. */
    categories: MenuCategory[]
    available: MenuProduct[]
    /** Nombres de lo que existe en el menú pero hoy está apagado para el bot. */
    unavailableNames: string[]
    byId: Map<string, MenuProduct>
    byCode: Map<string, MenuProduct>
}

export type ServiceType = 'unknown' | 'delivery' | 'pickup'

/** ing: '' = sin preguntar todavía · 'all' = con todos los ingredientes · 'custom' = el cliente quitó alguno (va en notes). */
export type IngredientAnswer = '' | 'all' | 'custom'

export type OrderItem = { productId: string; quantity: number; notes: string; ing: IngredientAnswer }

export type ChatStage = 'chatting' | 'awaiting_confirmation' | 'confirmed'

export type ChatState = {
    stage: ChatStage
    items: OrderItem[]
    serviceType: ServiceType
    address: string
    /** Referencia guardada del cliente (solo cuando confirmó su dirección guardada). */
    reference: string
    /** La dirección del pedido es la que ya teníamos guardada (si da otra, se descartan su referencia y su ubicación). */
    addressSaved: boolean
    location: { lat: number; lng: number; label: string } | null
    customerName: string
    pay: { kind: 'unknown' | 'exact' | 'amount'; amount: number }
    upsellAsked: boolean
    /** Ya se le preguntó si el pedido lleva todos los ingredientes (y falta su respuesta). */
    ingAsked: boolean
    /** Qué dato se le acaba de proponer confirmar con lo que ya tenemos guardado de él. */
    proposal: '' | 'address' | 'name'
    proposedAddr: boolean
    proposedName: boolean
    /** Lo que ya se mandó al local (la solicitud o la orden): para saber qué agregó el cliente después. */
    sentItems: OrderItem[]
    /** El cliente está agregando cosas a un pedido que ya está en cola. */
    amending: boolean
    /** Id de la solicitud en wa_orders. */
    waOrderId: string
    greeted: boolean
    /** Cuándo se mandó el menú por última vez (para no repetirlo si el cliente lo pide justo después). */
    menuAt: string
    /** Mensajes seguidos fuera de tema: tras 2 el bot deja de contestar (no gasta tokens). */
    offtopicStreak: number
    /** Huella del pedido que se le mostró al cliente para confirmar. */
    summaryHash: string
    confirmedAt: string | null
    /** Cuántos turnos con IA lleva este cliente hoy (YYYY-MM-DD). */
    day: string
    dayCalls: number
    /** Fuera de horario: cuántos avisos de "no hay servicio" se le dieron hoy (tras 3 el bot se calla). */
    closedDay: string
    closedNotices: number
    /** Últimos mensajes ya procesados (para ignorar repetidos). */
    seen: string[]
}

export const emptyState = (): ChatState => ({
    stage: 'chatting', items: [], serviceType: 'unknown', address: '', reference: '', addressSaved: false, location: null, customerName: '',
    pay: { kind: 'unknown', amount: 0 }, upsellAsked: false, ingAsked: false, proposal: '', proposedAddr: false, proposedName: false, sentItems: [], amending: false, waOrderId: '',
    greeted: false, menuAt: '', offtopicStreak: 0,
    summaryHash: '', confirmedAt: null, day: '', dayCalls: 0, closedDay: '', closedNotices: 0, seen: [],
})

export type HistoryMsg = { role: 'user' | 'assistant'; content: string }

export type TurnInput = {
    text: string
    location: { lat: number; lng: number; label: string } | null
    /** Nombre del perfil de WhatsApp del cliente (solo como pista). */
    pushname: string
    /** El texto viene de la transcripción de una nota de voz (puede traer errores de pronunciación). */
    fromAudio?: boolean
    /** Cliente registrado con ese teléfono (nombre y direcciones guardadas), si lo hay. */
    known?: KnownCustomer | null
}

/** Cliente que ya está registrado en el negocio (por su teléfono): lo que el bot puede confirmar en vez de preguntar. */
export type KnownCustomer = { name: string; addresses: KnownAddress[] }

/** Dirección guardada: la escrita (vacía si solo se conoce su ubicación), la referencia y el punto del mapa. */
export type KnownAddress = { address: string; reference: string; location: { lat: number; lng: number } | null }

export type ModelMessage = { role: 'system' | 'user' | 'assistant'; content: string }
export type ModelCall = (messages: ModelMessage[], schema: Record<string, unknown>) => Promise<{ content: string; tokens: number }>

/** Lo que hay que mandar al local cuando el cliente confirma: la solicitud completa, o solo lo que agregó después. */
export type Submit = { kind: 'create' | 'update'; items: OrderItem[] }

export type TurnResult = {
    /** Mensajes a mandar, en orden. Vacío = no contestar nada. */
    parts: string[]
    state: ChatState
    /** Texto de cada mensaje que va al historial (el menú largo se resume). */
    historyParts: string[]
    /** Segundos de silencio del bot en este chat (pidió una persona, o se está pasando de tema). */
    pauseMinutes: number
    /** Por qué no contesta o qué hizo (para los registros). */
    reason: string
    tokens: number
    aiCalls: number
    /** El cliente confirmó: el servidor lo manda al punto de venta antes de contestarle. */
    submit?: Submit
}
