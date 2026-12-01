// Interpreta un pedido dictado ("van a ser 5 hamburguesas grandes, una sin cebolla… a domicilio en
// la casa de Joaquín… paga con 500… el número es 961 872 0544") contra el MENÚ del negocio.
// Puro y sin red: corre en el navegador, sin costo y sin mandar el audio a ningún servicio.
// Compatible con Safari 12 (sin lookbehind ni \p{…}).

export type VoiceServiceType = 'dine_in' | 'takeaway' | 'delivery'

export interface CatalogProduct {
    id: string
    name: string
    price: number
    categoryName: string | null
}

export interface VoiceItem {
    /** null = no se sabe cuál (p. ej. "hamburguesa" y hay varias): se elige en la vista previa. */
    productId: string | null
    quantity: number
    notes: string
    /** Lo que se escuchó para esta línea (para revisar). */
    heard: string
    /** Productos posibles cuando no se pudo decidir. */
    alternatives: string[]
}

export interface VoiceDraft {
    items: VoiceItem[]
    serviceType: VoiceServiceType | null
    customerName: string
    table: string
    phone: string
    address: string
    reference: string
    payWith: number | null
    /** Frases con cantidad que no se pudieron relacionar con el menú. */
    unrecognized: string[]
}

// ───────────────────────── texto ─────────────────────────

/** Minúsculas sin acentos, MISMA longitud que el original (para recortar el texto original). */
export function foldKeep(s: string): string {
    let out = ''
    for (let i = 0; i < s.length; i++) {
        const ch = s.charAt(i)
        const base = ch.normalize('NFD').charAt(0).toLowerCase()
        out += base.length === 1 ? base : ch.toLowerCase()
    }
    return out
}

const fold = (s: string) => foldKeep(s).replace(/[^a-z0-9ñ]+/g, ' ').trim()

/** "hamburguesas" → "hamburguesa", "tacos" → "taco", "pasteles" → "pastel". */
export function singular(w: string): string {
    if (w.length > 4 && /[^aeiou]es$/.test(w) && !/(ces|ses)$/.test(w)) return w.slice(0, -2)
    if (w.length > 3 && /s$/.test(w) && !/(is|us)$/.test(w)) return w.slice(0, -1)
    return w
}

function editDistanceLe1(a: string, b: string): boolean {
    if (a === b) return true
    const la = a.length, lb = b.length
    if (Math.abs(la - lb) > 1) return false
    let i = 0, j = 0, diff = 0
    while (i < la && j < lb) {
        if (a.charAt(i) === b.charAt(j)) { i++; j++; continue }
        if (++diff > 1) return false
        if (la > lb) i++
        else if (lb > la) j++
        else { i++; j++ }
    }
    return diff + (la - i) + (lb - j) <= 1
}

/** Formas posibles en singular: "dobles" → doble / dobl, "panes" → pane / pan. */
function forms(w: string): string[] {
    const out = [w]
    if (w.length > 3 && /s$/.test(w)) out.push(w.slice(0, -1))
    if (w.length > 4 && /es$/.test(w)) out.push(w.slice(0, -2))
    return out
}

function levenshtein(a: string, b: string): number {
    const prev: number[] = []
    for (let j = 0; j <= b.length; j++) prev[j] = j
    for (let i = 1; i <= a.length; i++) {
        let diag = prev[0]
        prev[0] = i
        for (let j = 1; j <= b.length; j++) {
            const tmp = prev[j]
            prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1))
            diag = tmp
        }
    }
    return prev[b.length]
}

/** ¿La palabra dicha corresponde a la palabra del menú? (plural, una letra de diferencia). */
function sameWord(heard: string, menu: string): boolean {
    const fa = forms(heard), fb = forms(menu)
    for (const x of fa) for (const y of fb) if (x === y) return true
    const a = singular(heard), b = singular(menu)
    if (a === b) return true
    if (a.length >= 5 && b.length >= 5 && editDistanceLe1(a, b)) return true
    if (a.length >= 6 && b.length >= 6 && levenshtein(a, b) <= 2) return true
    // "coca" ↔ "cocacola", "hambur" ↔ "hamburguesa"
    if (a.length >= 4 && b.length >= 6 && b.indexOf(a) === 0) return true
    return false
}

// ───────────────────────── números ─────────────────────────

const UNITS: Record<string, number> = {
    un: 1, uno: 1, una: 1, unos: 1, unas: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
    once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
    veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
    veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
    treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
    cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500,
    seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
}

/** Lee un número en palabras o dígitos desde tokens[start]. "trescientos cincuenta" → 350, "mil" → 1000. */
export function readNumber(tokens: string[], start: number): { value: number; len: number } | null {
    const t0 = tokens[start]
    if (t0 === undefined) return null
    if (/^\d+$/.test(t0)) return { value: Number(t0), len: 1 }
    if (t0 === 'mil') return { value: 1000, len: 1 }
    if (UNITS[t0] === undefined) return null
    let total = 0, current = 0, i = start
    while (i < tokens.length) {
        const w = tokens[i]
        if (w === 'y' && i > start && UNITS[tokens[i + 1]] !== undefined && UNITS[tokens[i + 1]] < 10) { i++; continue }
        if (w === 'mil') { total += (current || 1) * 1000; current = 0; i++; continue }
        const v = UNITS[w]
        if (v === undefined) break
        current += v
        i++
        if (v < 10) break // "cinco hamburguesas": la unidad cierra el número
    }
    return { value: total + current, len: i - start }
}

// ───────────────────────── campos del pedido ─────────────────────────

interface Span { start: number; end: number }

const NAME_STOP = new Set([
    'y', 'va', 'van', 'en', 'que', 'para', 'con', 'numero', 'el', 'la', 'de', 'del', 'su', 'es', 'esta', 'a', 'al',
    'telefono', 'paga', 'pagar', 'pagara', 'por', 'domicilio', 'llevar', 'aqui', 'recoger', 'mesa', 'quiere', 'pide',
])

/** Capitaliza cada palabra: "joaquin perez" → "Joaquin Perez" (con los acentos que vinieron). */
const titleCase = (s: string) => s.replace(/\S+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1))
const cleanSpaces = (s: string) => s.replace(/\s+/g, ' ').replace(/\s+([,.;])/g, '$1').trim()
const capFirst = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s)

// Marcadores (sobre el texto doblado: minúsculas sin acentos).
const RE_PHONE = /(?:\+?\s*52[\s-]*)?(\d[\d\s.-]{8,18}\d)/g
const RE_PHONE_LEAD = /(?:(?:y\s+)?(?:el|su|mi)\s+)?(?:numero|telefono|tel|cel|celular|whatsapp|whats)(?:\s+(?:de\s+)?(?:telefono|celular|contacto|whatsapp))?(?:\s+es)?(?:\s+el)?[\s:]*$/
const RE_PAY = /(?:va\s+a\s+pagar|me\s+va\s+a\s+pagar|pagara|pagaria|paga|pagar|pago|trae|tiene)\s+con\s+|\bcon\s+(?:un\s+)?billete\s+(?:de\s+)?|(?:lleva(?:le)?|llevar|llevale)\s+cambio\s+(?:de|para)\s+|cambio\s+(?:de|para)\s+/g
const RE_NAME = /(?:a\s+nombre\s+de|al\s+nombre\s+de|(?:con\s+)?nombre\s+de|se\s+llama|de\s+parte\s+de|el\s+cliente\s+es|la\s+clienta\s+es|nombre\s+(?:del\s+cliente\s+)?es|es\s+para|pedido\s+(?:es\s+)?(?:para|de)|orden\s+(?:es\s+)?para|para\s+(?:el\s+senor|la\s+senora|la\s+senorita|el\s+joven|don|dona))\s+/g
/** Palabras de dígitos dichas una por una al dictar un teléfono ("nueve seis uno…") */
const DIGIT_WORDS: Record<string, string> = { cero: '0', uno: '1', una: '1', un: '1', dos: '2', tres: '3', cuatro: '4', cinco: '5', seis: '6', siete: '7', ocho: '8', nueve: '9' }
const RE_PHONE_MARK = /\b(?:numero|telefono|tel|cel|celular|whatsapp|whats)\b(?:\s+(?:de\s+)?(?:telefono|celular|contacto|whatsapp))?(?:\s+es)?(?:\s+el)?[\s:]*/g
const RE_TABLE = /\bmesa\s+(?:numero\s+)?(\d+|[a-z]+)/g
const RE_ADDRESS = /(?:va\s+a\s+quedar\s+en|va\s+a\s+ser\s+en|queda\s+en|se\s+entrega\s+en|entregar(?:lo|la|los|las)?\s+en|entrega\s+en|llevar(?:lo|la|los|las|selo|sela)?\s+a|mandar(?:lo|la|los|las)?\s+a|enviar(?:lo|la|los|las)?\s+a|la\s+direccion\s+es|direccion|domicilio\s+(?:es|en)|vive\s+en|a\s+la\s+casa\s+de|en\s+la\s+casa\s+de|en\s+casa\s+de|a\s+casa\s+de|calle|avenida|colonia|barrio|fraccionamiento|privada|andador)\b/g
const RE_REFERENCE = /\b(?:por\s+donde|cerca\s+de|frente\s+a|enfrente\s+de|junto\s+a|a\s+un\s+lado\s+de|al\s+lado\s+de|enseguida\s+de|atras\s+de|detras\s+de|esquina\s+con|a\s+la\s+vuelta|mas\s+abajo|mas\s+arriba|porton|reja|casa\s+(?:de\s+)?color|casa\s+(?:azul|verde|blanca|amarilla|roja|rosa|rosada|naranja|gris|cafe|morada|beige|de\s+dos\s+pisos))\b/
/** Lo que corta una dirección: el inicio de otro dato. */
const RE_FIELD_START = /(?:\bva\s+a\s+pagar\b|\bpaga(?:ra|ria)?\s+con\b|\bpagar\s+con\b|\btrae\s+(?:un\s+billete|uno|una)\b|\bcambio\s+(?:de|para)\b|\bcon\s+(?:un\s+)?billete\b|\b(?:el|su|y\s+el)\s+(?:numero|telefono|celular)\b|\b(?:numero|telefono|celular|whatsapp)\s+(?:es|de)\b|\ba\s+nombre\s+de\b|\bse\s+llama\b|\bpara\s+llevar\b|\bpara\s+recoger\b|\by\s+(?:tambien|ademas)\b|\btambien\b|\bademas\b|\d{3}[\s.-]?\d{3}[\s.-]?\d{2})/
const RE_DELIVERY = /\b(?:a\s+domicilio|domicilio|envio|enviar(?:lo|la|los|las)?|mandar(?:lo|la|los|las)?|entregar|repartidor|a\s+su\s+casa)\b/
const RE_TAKEAWAY = /\b(?:para\s+llevar|pasa(?:n|ra|ran)?\s+a\s+recoger|para\s+recoger|recoge(?:n|ra|r)?|lo\s+recogen)\b/
const RE_DINE_IN = /\b(?:para\s+aqui|comer\s+aqui|para\s+comer\s+aqui|en\s+el\s+local|para\s+comer\s+en\s+el\s+local)\b/

/** Palabras de relleno que no son producto ni nota. */
const FILLER = new Set([
    'de', 'del', 'el', 'la', 'los', 'las', 'y', 'e', 'que', 'va', 'van', 'a', 'ser', 'sea', 'sean', 'son', 'es', 'esta',
    'todas', 'todos', 'ellas', 'ellos', 'pues', 'bueno', 'porfa', 'por', 'favor', 'tambien', 'ademas', 'quiero',
    'quiere', 'dame', 'deme', 'me', 'das', 'da', 'pone', 'pones', 'manda', 'mandas', 'pedido', 'orden', 'ordenes',
    'mas', 'otra', 'otro', 'otras', 'otros', 'resto', 'demas', 'le', 'les', 'lo', 'una', 'uno', 'un', 'unas', 'unos',
    'su', 'mi', 'tu', 'sus', 'ok', 'okay', 'entonces', 'este', 'eh', 'mm', 'aja', 'oye', 'mira', 'hola', 'listo', 'nada', 'mas', 'ya', 'seria', 'serian',
])

const NOTE_START = /^(sin|con|extra|bien|poco|poca|mucho|mucha|doble|aparte|separad|light|natural|frio|fria|caliente|tibi|sola|solo|puro|pura|nada|todo|que|mitad|media)/

// ───────────────────────── intérprete ─────────────────────────

interface IndexedProduct {
    p: CatalogProduct
    nameTokens: string[]
    catTokens: string[]
}

const STOP = new Set(['de', 'del', 'con', 'la', 'el', 'al', 'a', 'y', 'en', 'los', 'las', 'ml', 'lt', 'l', 'gr', 'g', 'kg', 'pz', 'pzs', 'orden'])

function indexCatalog(products: CatalogProduct[]): IndexedProduct[] {
    return products.map((p) => ({
        p,
        nameTokens: fold(p.name).split(' ').filter((t) => t && !STOP.has(t) && !/^\d+$/.test(t)),
        catTokens: fold(p.categoryName || '').split(' ').filter((t) => t && !STOP.has(t)),
    }))
}

export function parseVoiceOrder(raw: string, products: CatalogProduct[]): VoiceDraft {
    const text = cleanSpaces(String(raw || '').replace(/[“”"]/g, ' '))
    const f = foldKeep(text)
    const used: boolean[] = new Array(text.length).fill(false)
    const take = (s: Span) => { for (let i = s.start; i < s.end; i++) used[i] = true }
    const free = (s: Span) => { for (let i = s.start; i < s.end; i++) if (used[i]) return false; return true }

    const draft: VoiceDraft = {
        items: [], serviceType: null, customerName: '', table: '', phone: '', address: '', reference: '', payWith: null, unrecognized: [],
    }

    // 1) Teléfono: 10 dígitos (con o sin espacios / guiones / +52)
    RE_PHONE.lastIndex = 0
    for (let m = RE_PHONE.exec(f); m; m = RE_PHONE.exec(f)) {
        let digits = m[0].replace(/\D/g, '')
        if (digits.length === 12 && digits.indexOf('52') === 0) digits = digits.slice(2)
        if (digits.length !== 10 || draft.phone) continue
        draft.phone = digits
        const before = f.slice(Math.max(0, m.index - 60), m.index)
        const lead = before.match(RE_PHONE_LEAD)
        take({ start: m.index - (lead ? lead[0].length : 0), end: m.index + m[0].length })
    }

    // 1b) Si no hubo 10 dígitos seguidos: lo que venga después de "número / teléfono", aunque se
    //     haya dicho en palabras ("nueve seis uno…") o falten dígitos (se marca para revisar).
    if (!draft.phone) {
        RE_PHONE_MARK.lastIndex = 0
        for (let m = RE_PHONE_MARK.exec(f); m; m = RE_PHONE_MARK.exec(f)) {
            const start = m.index + m[0].length
            const re = /[a-z0-9]+/g
            re.lastIndex = start
            let digits = ''
            let end = start
            for (let t = re.exec(f); t; t = re.exec(f)) {
                const w = t[0]
                if (/^\d+$/.test(w)) digits += w
                else if (DIGIT_WORDS[w] !== undefined) digits += DIGIT_WORDS[w]
                else if (w === 'y' || w === 'guion') { /* separador */ }
                else break
                end = t.index + w.length
                if (digits.length >= 12) break
            }
            if (digits.length === 12 && digits.indexOf('52') === 0) digits = digits.slice(2)
            if (digits.length >= 7) {
                draft.phone = digits
                take({ start: m.index, end })
                break
            }
        }
    }

    // 2) Con cuánto paga
    RE_PAY.lastIndex = 0
    for (let m = RE_PAY.exec(f); m; m = RE_PAY.exec(f)) {
        if (draft.payWith != null) break
        const startTail = m.index + m[0].length
        const tailTokens = f.slice(startTail).split(/\s+/)
        let k = 0, consumed = 0
        const skip = new Set(['un', 'uno', 'una', 'billete', 'de', '$', 'el', 'los'])
        while (k < tailTokens.length && skip.has(tailTokens[k].replace(/[$,.]/g, '') || '$')) { consumed += tailTokens[k].length + 1; k++ }
        const nums = tailTokens.slice(k).map((t) => t.replace(/[$,]/g, '').replace(/\.$/, ''))
        const n = readNumber(nums, 0)
        if (!n || n.value < 20) continue
        draft.payWith = n.value
        let len = 0
        for (let j = 0; j < n.len; j++) len += tailTokens[k + j].length + 1
        if (tailTokens[k + n.len] === 'pesos') len += 6
        take({ start: m.index, end: Math.min(f.length, startTail + consumed + len) })
    }

    // 3) Mesa
    RE_TABLE.lastIndex = 0
    for (let m = RE_TABLE.exec(f); m; m = RE_TABLE.exec(f)) {
        const n = readNumber([m[1]], 0)
        if (!n) continue
        draft.table = `Mesa ${n.value}`
        draft.serviceType = 'dine_in'
        take({ start: m.index, end: m.index + m[0].length })
        break
    }

    // 4) Nombre del cliente (antes que la dirección: "a nombre de Ana" no es dirección)
    RE_NAME.lastIndex = 0
    for (let m = RE_NAME.exec(f); m; m = RE_NAME.exec(f)) {
        const start = m.index + m[0].length
        const words: string[] = []
        let end = start
        const re = /\S+/g
        re.lastIndex = start
        for (let w = re.exec(f); w && words.length < 3; w = re.exec(f)) {
            const token = w[0].replace(/[^a-zñ]/g, '')
            if (!token || NAME_STOP.has(token) || used[w.index] || UNITS[token] !== undefined) break
            words.push(text.slice(w.index, w.index + w[0].length).replace(/[,.;:]+$/, ''))
            end = w.index + w[0].length
        }
        if (!words.length) continue
        draft.customerName = titleCase(words.join(' '))
        take({ start: m.index, end })
        break
    }

    // 5) Dirección y referencia (hasta el siguiente dato)
    RE_ADDRESS.lastIndex = 0
    for (let m = RE_ADDRESS.exec(f); m; m = RE_ADDRESS.exec(f)) {
        if (!free({ start: m.index, end: m.index + m[0].length })) continue
        const marker = m[0]
        // "para llevar a…" es el tipo de servicio, no "llevarlo a <dirección>"
        if (/^llevar/.test(marker) && /para\s+$/.test(f.slice(Math.max(0, m.index - 6), m.index))) continue
        // "domicilio" solo ("a domicilio") no es dirección
        if (/^domicilio\b/.test(marker) && !/^domicilio\s+(es|en)/.test(marker)) continue
        // La dirección arranca DESPUÉS del verbo ("va a quedar en …") o EN la palabra ("calle 5", "en la casa de …")
        const keepWord = /^(calle|avenida|colonia|barrio|fraccionamiento|privada|andador)/.test(marker)
        const casa = /casa\s+de$/.test(marker)
        let start = keepWord ? m.index : m.index + marker.length
        if (casa) start = m.index + marker.lastIndexOf('casa')
        // Hasta el siguiente dato ya tomado o el inicio de otro campo
        let end = f.length
        for (let i = start; i < f.length; i++) if (used[i]) { end = i; break }
        const rest = f.slice(start, end)
        const cut = rest.search(RE_FIELD_START)
        if (cut > 0) end = start + cut
        const original = text.slice(start, end)
        if (original.replace(/[^a-zA-Z0-9]/g, '').length < 3) continue
        take({ start: m.index, end })
        // Referencia: "por donde vive Chalo, más abajo"
        const fo = foldKeep(original)
        const refAt = fo.search(RE_REFERENCE)
        let addr = refAt > 0 ? original.slice(0, refAt) : original
        let ref = refAt > 0 ? original.slice(refAt) : ''
        addr = addr.replace(/\b(est[aá]|queda|que\s+est[aá])\s+en\s+(el|la)?\s*/gi, ', ').replace(/^[\s,]+|[\s,.]+$/g, '')
        // "la colonia Centro" → "colonia Centro"; "…Joaquín, en el barrio El Pozo" → "…Joaquín, barrio El Pozo"
        addr = addr.replace(/^(la|el)\s+(?=(colonia|calle|avenida|barrio|privada|fraccionamiento|casa|esquina|andador)\b)/i, '')
        addr = addr.replace(/,\s*en\s+(el|la)\s+(?=(colonia|calle|avenida|barrio|privada|fraccionamiento|esquina|andador)\b)/gi, ', ')
        ref = ref.replace(/^[\s,]+|[\s,.]+$/g, '')
        draft.address = capFirst(cleanSpaces(addr.replace(/\s*,\s*,/g, ',')))
        draft.reference = capFirst(cleanSpaces(ref))
        draft.serviceType = 'delivery'
        break
    }

    // 4b) Sin "a nombre de": 2–4 palabras seguidas con mayúscula (nombre propio) que no sean del
    //     menú ni de una dirección: "…grandes de Mauri Gordillo Macán, el número…"
    if (!draft.customerName) {
        const menuWords = new Set<string>()
        for (const p of products) {
            for (const w of fold(`${p.name} ${p.categoryName || ''}`).split(' ')) if (w) menuWords.add(singular(w))
        }
        const NOT_NAME = /^(calle|avenida|av|colonia|col|barrio|privada|fraccionamiento|casa|esquina|mesa|el|la|los|las|de|del|y|va|van|una|uno|un|con|sin|para|por|es|son|pedido|orden|hola|buenas|buenos|numero|telefono)$/
        const re = /[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+/g
        for (let m = re.exec(text); m; m = re.exec(text)) {
            const run: { s: number; e: number; w: string }[] = []
            let r: RegExpExecArray | null = m
            let last = m.index - 1
            while (r && (run.length === 0 || /^\s+$/.test(text.slice(last, r.index)))) {
                const fw = foldKeep(r[0])
                if (used[r.index] || NOT_NAME.test(fw) || menuWords.has(singular(fw))) break
                run.push({ s: r.index, e: r.index + r[0].length, w: r[0] })
                last = r.index + r[0].length
                r = re.exec(text)
            }
            // Una palabra al inicio de una oración no cuenta (la mayúscula es por la oración)
            const startsSentence = run.length > 0 && /(^|[.!?]\s*)$/.test(text.slice(0, run[0].s))
            const names = startsSentence ? run.slice(1) : run
            if (names.length >= 2 && names.length <= 4) {
                draft.customerName = names.map((x) => x.w).join(' ')
                // También el "de" / "para" de antes: "…grandes de Mauri…"
                const before = f.slice(Math.max(0, names[0].s - 6), names[0].s)
                const lead = before.match(/(de|para|a)\s+$/)
                take({ start: names[0].s - (lead ? lead[0].length : 0), end: names[names.length - 1].e })
                break
            }
            if (!r) break
            if (r !== m) re.lastIndex = r.index
        }
    }

    // 6) Tipo de servicio (si la dirección no lo decidió)
    if (!draft.serviceType) {
        if (RE_DELIVERY.test(f)) draft.serviceType = 'delivery'
        else if (RE_TAKEAWAY.test(f)) draft.serviceType = 'takeaway'
        else if (RE_DINE_IN.test(f)) draft.serviceType = 'dine_in'
    }
    // Quitar del texto de productos las frases de servicio
    ;[RE_DELIVERY, RE_TAKEAWAY, RE_DINE_IN].forEach((re) => {
        const g = new RegExp(re.source, 'g')
        for (let m = g.exec(f); m; m = g.exec(f)) take({ start: m.index, end: m.index + m[0].length })
    })

    // 7) Productos: lo que queda
    draft.items = parseItems(text, f, used, indexCatalog(products), draft.unrecognized)
    return draft
}

// ───────────────────────── productos ─────────────────────────

interface Tok { w: string; orig: string; start: number; end: number; product?: number }

function parseItems(text: string, f: string, used: boolean[], catalog: IndexedProduct[], unrecognized: string[]): VoiceItem[] {
    // Tokens libres (lo ya tomado por otros campos se vuelve un corte)
    const toks: (Tok | null)[] = []
    const re = /[a-z0-9ñ]+/g
    let lastEnd = 0
    for (let m = re.exec(f); m; m = re.exec(f)) {
        const s = m.index, e = s + m[0].length
        let isUsed = false
        for (let i = s; i < e; i++) if (used[i]) { isUsed = true; break }
        if (isUsed) { if (toks.length && toks[toks.length - 1] !== null) toks.push(null); continue }
        // Puntuación fuerte entre palabras = corte
        if (/[.;!?]/.test(f.slice(lastEnd, s)) && toks.length && toks[toks.length - 1] !== null) toks.push(null)
        toks.push({ w: m[0], orig: text.slice(s, e), start: s, end: e })
        lastEnd = e
    }

    // a) Nombres completos del menú dichos tal cual ("orden de 5 tacos al pastor"): se fijan primero,
    //    así el "5" de dentro del nombre no se toma como cantidad.
    const fullNames = catalog
        .map((c, idx) => ({ idx, words: fold(c.p.name).split(' ').filter(Boolean) }))
        .filter((x) => x.words.length >= 2)
        .sort((a, b) => b.words.length - a.words.length)
    for (const { idx, words } of fullNames) {
        for (let i = 0; i + words.length <= toks.length; i++) {
            let ok = true
            for (let j = 0; j < words.length; j++) {
                const t = toks[i + j]
                if (!t || t.product !== undefined || !sameWord(t.w, words[j])) { ok = false; break }
            }
            if (ok) for (let j = 0; j < words.length; j++) (toks[i + j] as Tok).product = idx
        }
    }

    // b) Menciones: cada cantidad abre una; lo que sigue (hasta la siguiente cantidad) dice qué es.
    interface Mention { qty: number | null; qtyWord: string; words: Tok[]; sub: 'rest' | 'one' | null }
    const mentions: Mention[] = []
    let cur: Mention | null = null
    for (let i = 0; i < toks.length; i++) {
        const t = toks[i]
        if (t === null) { cur = null; continue }
        if (t.product === undefined) {
            const prev = i > 0 ? toks[i - 1] : null
            const next = toks[i + 1]
            // "un poco de", "una vez", "un chorrito": no son cantidades
            const notQty = /^(un|una|uno)$/.test(t.w) && next && /^(poco|poca|chorrito|toque|vez|ratito|momento|lado)$/.test(next.w)
            // "las otras", "el resto", "las demás" = lo que falta; "la otra" / "otra" = una más
            const isRest = /^(otras|otros|resto|demas)$/.test(t.w) && (!prev || /^(el|las|los)$/.test(prev.w))
            const num = !notQty ? readNumber(toks.slice(i).map((x) => (x ? x.w : '')), 0) : null
            const numIsQty = num && num.value > 0 && num.value <= 60
            if (isRest || /^(otra|otro)$/.test(t.w)) {
                cur = { qty: isRest ? null : 1, qtyWord: t.w, words: [], sub: isRest ? 'rest' : (prev && /^(la|el)$/.test(prev.w) ? 'one' : null) }
                mentions.push(cur)
                const after = isRest ? readNumber(toks.slice(i + 1).map((x) => (x ? x.w : '')), 0) : null
                if (after && after.value > 0 && after.value <= 60) {
                    cur.qty = after.value
                    cur.qtyWord = `${t.w} ${toks.slice(i + 1, i + 1 + after.len).map((x) => (x ? x.orig : '')).join(' ')}`
                    i += after.len
                }
                continue
            }
            if (numIsQty && num) {
                cur = { qty: num.value, qtyWord: toks.slice(i, i + num.len).map((x) => (x ? x.orig : '')).join(' '), words: [], sub: null }
                mentions.push(cur)
                i += num.len - 1
                // "un par de" → 2, "media docena" → 6, "una docena" → 12
                const n1 = toks[i + 1], n2 = toks[i + 2]
                if (n1 && n1.w === 'par' && n2 && n2.w === 'de') { cur.qty = 2 * (cur.qty || 1); i += 2 }
                else if (n1 && n1.w === 'docena') { cur.qty = 12 * (cur.qty || 1); i += 1 }
                continue
            }
            if (t.w === 'media' && toks[i + 1] && (toks[i + 1] as Tok).w === 'docena') {
                cur = { qty: 6, qtyWord: 'media docena', words: [], sub: null }
                mentions.push(cur)
                i += 1
                continue
            }
        }
        if (!cur) { cur = { qty: null, qtyWord: '', words: [], sub: null }; mentions.push(cur) }
        cur.words.push(t)
    }

    // c) Cada mención → producto + notas
    const items: VoiceItem[] = []
    let base: { item: VoiceItem; total: number; specified: number } | null = null
    for (const m of mentions) {
        // Lo escuchado, sin conectores sueltos al final ("uno sin cebolla y" → "uno sin cebolla")
        const heard = cleanSpaces(`${m.qtyWord} ${m.words.map((w) => w.orig).join(' ')}`)
            .replace(/(\s+(y|e|la|el|las|los|de|que|a))+$/i, '')
        const pick = matchProduct(m.words, catalog)
        const usedWords = new Set(pick ? pick.matched : [])
        const noteWords = m.words.filter((_, i) => !usedWords.has(i))
        const notes = cleanNotes(noteWords)

        if (pick && (pick.productId || pick.alternatives.length)) {
            const qty = m.qty == null ? 1 : m.qty
            const item: VoiceItem = { productId: pick.productId, quantity: qty, notes, heard, alternatives: pick.alternatives }
            items.push(item)
            base = { item, total: qty, specified: 0 }
            continue
        }
        // Sin producto: ¿es la especificación de unidades del producto anterior?
        // "5 hamburguesas, una sin cebolla, la otra sin piña"
        const looksLikeSpec = base && (notes ? NOTE_START.test(foldKeep(notes)) || m.sub !== null : m.sub === 'rest')
        if (base && looksLikeSpec) {
            const remaining = base.total - base.specified
            const qty = m.sub === 'rest' ? (m.qty || Math.max(1, remaining)) : (m.qty || 1)
            const spec: VoiceItem = {
                productId: base.item.productId, quantity: qty, notes, heard, alternatives: base.item.alternatives,
            }
            base.specified += qty
            // Se descuentan de la línea base (que conserva sus notas generales, p. ej. "con todo")
            base.item.quantity = Math.max(0, base.total - base.specified)
            items.push(spec)
            if (base.specified > base.total) { base.total = base.specified; base.item.quantity = 0 }
            continue
        }
        // Nota suelta pegada al producto anterior ("…con todo")
        if (base && !m.qty && notes) {
            base.item.notes = cleanSpaces(`${base.item.notes} ${notes}`)
            continue
        }
        if (m.words.length && (m.qty || m.words.length >= 1) && notes) unrecognized.push(heard)
    }
    // Líneas base que quedaron en 0 (todas sus unidades se especificaron)
    return items.filter((i) => i.quantity > 0).map((i) => ({ ...i, notes: capFirst(i.notes) }))
}

function cleanNotes(words: Tok[]): string {
    const list = words.map((w) => ({ w: w.w, o: w.orig }))
    // quitar relleno al inicio y al final ("va a ser sin piña y la" → "sin piña")
    while (list.length && FILLER.has(list[0].w) && !NOTE_START.test(list[0].w)) list.shift()
    while (list.length && FILLER.has(list[list.length - 1].w)) list.pop()
    return list.map((x) => x.o).join(' ').trim()
}

/** El mejor producto para estas palabras. `matched`: índices de palabras que son del nombre / categoría. */
function matchProduct(words: Tok[], catalog: IndexedProduct[]): { productId: string | null; alternatives: string[]; matched: number[] } | null {
    if (!words.length) return null
    // Nombre completo ya fijado
    const fixed = words.find((w) => w.product !== undefined)
    if (fixed && fixed.product !== undefined) {
        const matched: number[] = []
        const cat = catalog[fixed.product]
        words.forEach((w, i) => {
            if (w.product === fixed.product || (w.product === undefined && cat.catTokens.some((ct) => sameWord(w.w, ct)))) matched.push(i)
        })
        return { productId: cat.p.id, alternatives: [], matched }
    }
    let best: { idx: number; score: number; nameHits: number; matched: number[] }[] = []
    let bestScore = 0
    catalog.forEach((c, idx) => {
        const matched: number[] = []
        let nameHits = 0, catHit = false
        c.nameTokens.forEach((nt) => {
            const k = words.findIndex((w, i) => matched.indexOf(i) < 0 && sameWord(w.w, nt))
            if (k >= 0) { matched.push(k); nameHits++ }
        })
        c.catTokens.forEach((ct) => {
            const k = words.findIndex((w, i) => matched.indexOf(i) < 0 && sameWord(w.w, ct))
            if (k >= 0) { matched.push(k); catHit = true }
        })
        if (!nameHits && !catHit) return
        // Nombre completo dicho pesa más; la categoría desempata
        const complete = c.nameTokens.length > 0 && nameHits === c.nameTokens.length
        const score = nameHits * 2 + (catHit ? 1 : 0) + (complete ? 1.5 : 0) - c.nameTokens.length * 0.05
        if (score > bestScore + 1e-9) { bestScore = score; best = [{ idx, score, nameHits, matched }] }
        else if (Math.abs(score - bestScore) < 1e-9) best.push({ idx, score, nameHits, matched })
    })
    if (!best.length) return null
    if (best.length === 1 && (best[0].nameHits > 0 || catalog.filter((c) => sameCat(c, catalog[best[0].idx])).length === 1)) {
        return { productId: catalog[best[0].idx].p.id, alternatives: [], matched: best[0].matched }
    }
    // Solo se dijo la categoría ("hamburguesa") y hay varias: se elige en la vista previa
    const pool = best.length > 1 ? best.map((b) => b.idx) : catalog.map((c, i) => (sameCat(c, catalog[best[0].idx]) ? i : -1)).filter((i) => i >= 0)
    return { productId: null, alternatives: pool.map((i) => catalog[i].p.id), matched: best[0].matched }
}

const sameCat = (a: IndexedProduct, b: IndexedProduct) => (a.p.categoryName || '') === (b.p.categoryName || '')
