// Mensajes que arma el SERVIDOR (no la IA): menú, resumen del pedido y avisos fijos.
// Todos los precios y totales salen de aquí, calculados con los precios de la base.
import { norm } from './guard'
import type { BotSettings, ChatState, KnownCustomer, Menu, MenuProduct, OrderItem, PickupPoint } from './types'

// Emojis por código (el proyecto no permite emojis escritos en el código de la interfaz).
export const E = {
    wave: '\u{1F44B}',
    menu: '\u{1F4CB}',
    check: '\u{2705}',
    pin: '\u{1F4CD}',
    scooter: '\u{1F6F5}',
    bag: '\u{1F6CD}\u{FE0F}',
    cash: '\u{1F4B5}',
    thanks: '\u{1F64F}',
    fire: '\u{1F525}',
    bullet: '\u{2022}',
}

export const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2)}`
export const moneyFull = (n: number) => `$${n.toFixed(2)}`

const MAX_CHUNK = 3000

/** Menú bonito para WhatsApp. Con `categoryCode` solo esa categoría. Devuelve uno o más mensajes. */
export function renderMenu(menu: Menu, businessName: string, categoryCode?: string | null): string[] {
    const cats = categoryCode ? menu.categories.filter(c => c.code === categoryCode) : menu.categories
    const shown = cats.length ? cats : menu.categories
    const blocks = shown.map(c => {
        const lines = c.products.map(p => {
            const desc = p.description ? `\n   _${p.description}_` : ''
            return `${E.bullet} ${p.name} — *${money(p.price)}*${desc}`
        })
        return `*${c.name.toUpperCase()}*\n${lines.join('\n')}`
    })
    const header = shown.length === menu.categories.length
        ? `${E.menu} *Menú de ${businessName}*`
        : `${E.menu} *${shown.map(c => c.name).join(' y ')}* de ${businessName}`

    const out: string[] = []
    let cur = header
    for (const b of blocks) {
        if (cur.length + b.length + 2 > MAX_CHUNK && cur !== header) { out.push(cur); cur = b }
        else cur += `\n\n${b}`
    }
    out.push(cur)
    return out
}

/** «Grande» en la categoría «Hamburguesa» = «Hamburguesa Grande»; si el nombre ya dice la categoría, se deja igual. */
export function displayName(p: Pick<MenuProduct, 'name' | 'categoryName'>): string {
    const cat = p.categoryName.trim()
    const singular = cat.length > 4 && /s$/i.test(cat) ? cat.slice(0, -1) : cat
    if (!cat || cat === 'Otros' || norm(p.name).includes(norm(singular))) return p.name
    return `${cat} ${p.name}`
}

/** Lo que el sistema tiene anotado, para que el cliente lo vea: no depende de lo que la IA diga que anotó. */
export function renderLlevas(state: Pick<ChatState, 'items'>, menu: Menu): string {
    const { lines } = orderTotals(state, menu)
    return `${E.check} Anotado. Llevas en tu pedido:\n` + lines.map(l => `${E.bullet} ${l.quantity} × ${l.name}${l.notes ? ` _(${l.notes})_` : ''}`).join('\n')
}

export type Totals = { lines: { name: string; quantity: number; notes: string; amount: number }[]; total: number }

/** Texto de la nota de una línea para el cliente y para la orden: «con todo», «sin cebolla»… */
export const itemNote = (it: Pick<OrderItem, 'notes' | 'ing'>) => it.notes || (it.ing === 'all' ? 'con todo' : '')

export function orderTotals(state: Pick<ChatState, 'items'>, menu: Menu): Totals {
    const lines: Totals['lines'] = []
    const byKey = new Map<string, Totals['lines'][number]>()
    let total = 0
    for (const it of state.items) {
        const p = menu.byId.get(it.productId)
        if (!p) continue
        const amount = Math.round(p.price * it.quantity * 100) / 100
        total += amount
        const note = itemNote(it)
        const key = `${p.id}|${note}`
        const cur = byKey.get(key)
        if (cur) { cur.quantity += it.quantity; cur.amount = Math.round((cur.amount + amount) * 100) / 100; continue }
        const line = { name: displayName(p), quantity: it.quantity, notes: note, amount }
        byKey.set(key, line)
        lines.push(line)
    }
    return { lines, total: Math.round(total * 100) / 100 }
}

export const mapsLink = (lat: number, lng: number) => `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`

export const openPoints = (s: Pick<BotSettings, 'pickupPoints'>): PickupPoint[] => s.pickupPoints.filter(p => p.open)

/** ¿Hoy se puede recoger? Si hay puntos configurados, al menos uno debe estar abierto. */
export const pickupAvailable = (s: Pick<BotSettings, 'pickup' | 'pickupPoints'>) => s.pickup && (s.pickupPoints.length === 0 || openPoints(s).length > 0)

/** ¿El cliente pregunta dónde están o dónde recoger? (sobre el texto ya sin acentos) */
export const asksWhere = (plainText: string) =>
    /(donde|ubic|direccion)[^.?!]{0,40}(recog|recoj|pasar|paso|estan|encuentr|quedan|local|negocio|puntos?)|(recog|recoj|pasar|paso)[^.?!]{0,40}donde/.test(plainText)

/** ¿Pregunta cuánto tarda el pedido? (sobre el texto ya sin acentos) */
export const asksEta = (plainText: string) =>
    /(cuanto (tiempo|tarda|tardar|demora|falta|se tarda)|en cuanto (tiempo )?(estar|llega|esta listo|lo tienen|me lo)|tardaria|tardan|demoran|tiempo (de entrega|de espera|aproximado|estimado))/.test(plainText)

export const etaMessage = (eta: string) => `El tiempo aproximado de preparación es de ${eta}. Si va más rápido, te avisamos por aquí.`

/** Dónde se recoge hoy: la escribe el servidor con los puntos abiertos que configuró el dueño. */
export function pointsInfo(points: PickupPoint[]): string {
    if (points.length === 1) return `${E.pin} Hoy estamos en *${points[0].name}*${points[0].description ? `: ${points[0].description}` : ''}`
    return `${E.pin} Hoy estamos en:\n` + points.map(p => `${E.bullet} *${p.name}*${p.description ? ` — ${p.description}` : ''}`).join('\n') +
        `\n\nAl aceptar tu pedido te confirmamos en cuál te toca pasar.`
}

/** Aviso de dónde recoger, para el cliente (lo escribe el servidor con los datos del dueño). */
export const pickupNotice = (point: Pick<PickupPoint, 'name' | 'description'>) =>
    `${E.pin} Puedes pasar por tu pedido a *${point.name}*${point.description ? `: ${point.description}` : ''}
Cuando esté listo te aviso por aquí.`

/** Resumen del pedido para que el cliente lo confirme. */
export function renderSummary(state: ChatState, menu: Menu, points: PickupPoint[] = []): string {
    const { lines, total } = orderTotals(state, menu)
    const rows = lines.map(l => `${E.bullet} ${l.quantity} × ${l.name}${l.notes ? ` _(${l.notes})_` : ''} — ${moneyFull(l.amount)}`)
    const parts = [`${E.check} *Tu pedido${state.amending ? ' completo' : ''}*`, rows.join('\n'), `*Total: ${moneyFull(total)}*`]

    const where: string[] = []
    if (state.serviceType === 'delivery') {
        where.push(`${E.scooter} *A domicilio*`)
        if (state.address) where.push(`${E.pin} ${state.address}`)
        if (state.reference) where.push(`Referencia: ${state.reference}`)
        if (state.location) where.push(`${E.pin} ${state.addressSaved ? `Ubicación guardada: ${mapsLink(state.location.lat, state.location.lng)}` : 'Ubicación recibida'}`)
    } else if (state.serviceType === 'pickup') {
        if (points.length === 1) where.push(`${E.bag} *Para recoger en ${points[0].name}*`)
        else if (points.length > 1) where.push(`${E.bag} *Para recoger*
Te confirmamos en cuál punto pasar.`)
        else where.push(`${E.bag} *Para recoger en el local*`)
    }
    if (where.length) parts.push(where.join('\n'))
    if (state.customerName) parts.push(`A nombre de: *${state.customerName}*`)
    if (state.pay.kind === 'exact') parts.push(`${E.cash} Pago exacto`)
    if (state.pay.kind === 'amount') {
        const change = Math.round((state.pay.amount - total) * 100) / 100
        parts.push(`${E.cash} Pagas con ${moneyFull(state.pay.amount)}${change > 0 ? ` — tu cambio: ${moneyFull(change)}` : ''}`)
    }
    return parts.join('\n\n')
}

/** Qué falta preguntarle al cliente antes de poder cerrar el pedido. */
export function missingFields(state: ChatState, settings: Pick<BotSettings, 'delivery' | 'pickup' | 'askChange'> & Partial<Pick<BotSettings, 'ingredients' | 'ingredientCategoryIds'>>, menu?: Menu): string[] {
    const m: string[] = []
    if (state.items.length === 0) m.push('productos')
    if (menu && pendingIngredientItems(state, menu, settings).length > 0) m.push('si lo quiere con todos los ingredientes o sin alguno')
    if (state.serviceType === 'unknown') m.push('si es a domicilio o para recoger')
    if (state.serviceType === 'delivery' && !state.address && !state.location) m.push('domicilio (dirección escrita o ubicación)')
    if (!state.customerName) m.push('nombre para el pedido')
    if (settings.askChange && state.serviceType === 'delivery' && state.pay.kind === 'unknown') m.push('con cuánto paga (para llevar cambio) o si es pago exacto')
    return m
}

/** Huella del pedido: si cambia después de mostrar el resumen, hay que volver a confirmarlo. */
export function orderHash(state: ChatState): string {
    const items = [...state.items].sort((a, b) => a.productId.localeCompare(b.productId) || a.notes.localeCompare(b.notes)).map(i => `${i.productId}x${i.quantity}:${i.notes}:${i.ing}`).join('|')
    return [items, state.serviceType, state.address, state.reference, state.location ? `${state.location.lat},${state.location.lng}` : '', state.customerName, state.pay.kind, state.pay.amount].join('#')
}

// ── Avisos fijos (no pasan por la IA) ──────────────────────────────────────

export const CONFIRM_ASK = 'Si todo está bien, respóndeme *sí* y dejo tu pedido confirmado. Si quieres cambiar algo, dime qué.'

export const closingMessage = (name: string, serviceType: ChatState['serviceType'], saved?: Pick<ChatState, 'address' | 'reference' | 'addressSaved'>) =>
    `${E.check} ¡Listo${name ? `, ${name}` : ''}! Ya mandé tu pedido al local.\n` +
    // Con la dirección guardada se repite a dónde va y con qué referencia.
    (serviceType === 'delivery' && saved?.addressSaved ? `${E.pin} ${saved.address || 'Tu ubicación guardada'}${saved.reference ? `\nReferencia: ${saved.reference}` : ''}\n` : '') +
    `En cuanto lo acepten te aviso por aquí${serviceType === 'delivery' ? ' y te confirmamos el tiempo de entrega' : ''}.`

export const offTopicMessage = (business: string) =>
    `Hola ${E.wave} Soy el asistente de *${business}* y solo puedo ayudarte con nuestro menú y tus pedidos. ¿Se te antoja algo?`

/**
 * Fuera de horario: mensaje fijo (la IA no interviene). La primera vez del día explica y dice cuándo abren;
 * las siguientes veces es corto. `when` = "hoy a las 6:00 p.m." / "mañana a las 6:00 p.m.".
 */
export function closedMessages(businessName: string, closed: { when: string; closesLabel: string } | null, notices: number): string[] {
    if (!closed) return [`Por el momento ${businessName} no está tomando pedidos por aquí. Gracias por escribir.`]
    if (notices === 0) {
        return [
            `¡Hola! Gracias por escribir a ${businessName}. Por el momento no tenemos servicio.`,
            `Abrimos ${closed.when} y atendemos hasta las ${closed.closesLabel}. Escríbenos a esa hora y con gusto te tomamos tu pedido 🙌`,
        ]
    }
    return [`Seguimos sin servicio por ahora. Abrimos ${closed.when} 🙌`]
}

export const humanMessage = () => 'Claro, en un momento alguien del equipo te escribe por aquí.'

/** «¿Algo más?» sin volver a listar productos: el cliente ya tiene el menú. */
export function upsellQuestion(withAck: boolean): string {
    return `${withAck ? '' : 'Anotado. '}¿Deseas agregar algo más a tu pedido?`
}

/** La siguiente pregunta del pedido, fija: se usa cuando la IA contesta pero se le olvida preguntar lo que sigue. */
export function nextQuestion(state: ChatState, settings: Pick<BotSettings, 'delivery' | 'pickup' | 'askChange'> & IngSettings, menu?: Menu, known?: KnownCustomer | null): string | null {
    if (state.items.length === 0) return null
    if (menu) { const q = ingredientQuestion(state, menu, settings); if (q) return q }
    if (menu) { const kind = pendingProposal(state, settings, menu, known); if (kind && known) return proposalQuestion(kind, known) }
    if (state.serviceType === 'unknown') {
        return settings.delivery && settings.pickup ? '¿Tu pedido es para recoger en el local o a domicilio?'
            : settings.delivery ? '¿Tu pedido lo mandamos a domicilio?' : '¿Pasarías por tu pedido al local?'
    }
    if (state.serviceType === 'delivery' && !state.address && !state.location) return '¿Me das tu dirección completa (calle, número, colonia y referencias) o me mandas tu ubicación?'
    if (!state.customerName) return '¿A nombre de quién anoto el pedido?'
    if (settings.askChange && state.serviceType === 'delivery' && state.pay.kind === 'unknown') return '¿Con cuánto vas a pagar? Así te llevo tu cambio (o dime si es pago exacto).'
    return null
}

export const noDeliveryMessage = (pickup: boolean) =>
    pickup ? 'Por ahora no tenemos servicio a domicilio. Si gustas, puedes pasar por tu pedido al local.' : 'Por ahora no tenemos servicio a domicilio.'

// ── Ingredientes ───────────────────────────────────────────────────────────

type IngSettings = Partial<Pick<BotSettings, 'ingredients' | 'ingredientCategoryIds'>>

export const ingredientList = (settings: IngSettings): string[] =>
    (settings.ingredients || '').split(/,|\n|\s+y\s+/).map(x => x.trim()).filter(Boolean).slice(0, 20)

/** ¿Este producto lleva ingredientes que hay que confirmar? (su categoría está marcada en Ajustes) */
export function asksIngredients(productId: string, menu: Menu, settings: IngSettings): boolean {
    if (ingredientList(settings).length === 0) return false
    const p = menu.byId.get(productId)
    if (!p) return false
    const cat = menu.categories.find(c => c.code === p.categoryCode)
    return !!cat?.id && (settings.ingredientCategoryIds || []).includes(cat.id)
}

/** Líneas del pedido a las que todavía no se les confirma si llevan todos los ingredientes. */
export const pendingIngredientItems = (state: Pick<ChatState, 'items'>, menu: Menu, settings: IngSettings): OrderItem[] =>
    state.items.filter(i => !i.ing && !/\bsin\b/.test(i.notes) && asksIngredients(i.productId, menu, settings))

const joinList = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : xs[0] || '')

/** La pregunta fija de ingredientes: la arma el servidor con la lista que escribió el dueño. */
export function ingredientQuestion(state: Pick<ChatState, 'items'>, menu: Menu, settings: IngSettings): string | null {
    const pending = pendingIngredientItems(state, menu, settings)
    if (pending.length === 0) return null
    const list = joinList(ingredientList(settings))
    const products = [...new Map(pending.map(i => menu.byId.get(i.productId)).filter((p): p is MenuProduct => !!p).map(p => [p.id, p] as const)).values()]
    return products.length === 1
        ? `¿Tu ${productLabel(products[0])} va con todos los ingredientes (${list})? Si quieres quitarle alguno, dime cuál.`
        : `¿Tus productos van con todos los ingredientes (${list})? Si quieres quitarle alguno a alguno, dime cuál.`
}

const plain = norm

/** «Grande» en la categoría «Hamburguesa» se dice «hamburguesa *Grande*»: suena natural en vez de solo el nombre del producto. */
export function productLabel(p: Pick<MenuProduct, 'name' | 'categoryName'>): string {
    const cat = p.categoryName.trim()
    const singular = cat.length > 4 && /s$/i.test(cat) ? cat.slice(0, -1) : cat
    const bare = plain(singular)
    if (!bare || plain(p.name).includes(bare)) return `*${p.name}*`
    return `${singular.toLowerCase()} *${p.name}*`
}

// ── Cliente registrado: se confirma lo que ya tenemos en vez de preguntarlo de nuevo ──

/** Qué dato toca proponerle confirmar ahora (null = se pregunta normal o no toca). Mismo orden que nextQuestion. */
export function pendingProposal(state: ChatState, settings: Pick<BotSettings, 'delivery' | 'pickup' | 'askChange'> & IngSettings, menu: Menu, known: KnownCustomer | null | undefined): 'address' | 'name' | null {
    if (!known || state.items.length === 0 || state.serviceType === 'unknown') return null
    if (pendingIngredientItems(state, menu, settings).length > 0) return null
    if (state.serviceType === 'delivery' && !state.address && !state.location) return known.addresses.length > 0 && !state.proposedAddr ? 'address' : null
    if (!state.customerName) return known.name && !state.proposedName ? 'name' : null
    return null
}

export function proposalQuestion(kind: 'address' | 'name', known: KnownCustomer): string {
    if (kind === 'name') return `Tu pedido queda a nombre de *${known.name}*. ¿Está bien? Si es a nombre de otra persona, dime cuál.`
    const a = known.addresses[0]
    const ref = a.reference ? `\nReferencia: ${a.reference}` : ''
    return a.address
        ? `¿Te lo llevamos a *${a.address}*?${ref}\nRespóndeme *sí*, o mándame la otra dirección (o tu ubicación).`
        : `¿Te lo llevamos a la misma ubicación que tenemos guardada?${a.location ? `\n${mapsLink(a.location.lat, a.location.lng)}` : ''}${ref}\nRespóndeme *sí*, o mándame la otra dirección (o tu ubicación).`
}

/** Respuesta a «¿cuánto sería?»: solo el total del pedido que lleva. */
export const totalMessage = (total: number) => `El total de tu pedido sería de *${moneyFull(total)}*.`

export const CONFIRM_ASK_UPDATE = 'Si todo está bien, respóndeme *sí* y actualizo tu pedido. Si quieres cambiar algo, dime qué.'

export const updatedMessage = () => `${E.check} ¡Listo! Ya agregué eso a tu pedido.`

export const cantChangeMessage = () => 'Eso ya no lo puedo cambiar por aquí porque tu pedido está en preparación. En un momento alguien del equipo te escribe para ayudarte.'

export const submitFailedMessage = () => 'Tuve un problema para mandar tu pedido. En un momento alguien del equipo te escribe por aquí para tomarlo.'

export const acceptedMessage = (name: string, point?: Pick<PickupPoint, 'name' | 'description'> | null) =>
    `${E.check} ¡Tu pedido fue aceptado${name ? `, ${name}` : ''}! Ya lo estamos preparando ${E.fire}` + (point ? `

${pickupNotice(point)}` : '')

export const rejectedMessage = (reason: string) =>
    `Lo sentimos, por ahora no pudimos tomar tu pedido${reason ? `: ${reason}` : ''}. Gracias por escribirnos ${E.thanks}`

export const audioFailedMessage = (why: 'largo' | 'error') =>
    why === 'largo'
        ? 'Tu audio es un poco largo para mí. ¿Me lo puedes escribir o mandar uno más corto?'
        : 'No alcancé a escucharte bien. ¿Me lo puedes escribir o mandar el audio otra vez?'

export const noPickupMessage = () => 'Por ahora solo mandamos a domicilio, no se puede recoger en el local.'

export const menuAlreadySent = () => 'Ese es nuestro menú, justo arriba. ¿Qué se te antoja?'

export const bigOrderMessage = () => 'Para pedidos grandes te atiende directamente alguien del equipo. En un momento te escribe por aquí.'

export const afterConfirmMessage = () => 'Tu pedido ya quedó anotado. Si necesitas cambiar algo, en un momento alguien del equipo te contesta por aquí.'

export const welcomeFallback = (business: string) =>
    `Hola ${E.wave} Gracias por escribir a *${business}*. En un momento te atendemos.`

export const noServiceMessage = (business: string) =>
    `Hola ${E.wave} Por hoy no estamos tomando pedidos por WhatsApp en *${business}*. ¡Gracias por escribirnos!`

export const FALLBACK_REPLY = '¡Con gusto te ayudo! ¿Qué se te antoja hoy?'
