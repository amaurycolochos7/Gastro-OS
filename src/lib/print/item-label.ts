// Nombre del producto para el TICKET: si el nombre no dice qué es ("Grande", "Gansito", "Oreo"),
// se antepone la categoría abreviada ("Hamb. Grande", "Frappe Gansito"). Puro: lo usan el agente
// (ESC/POS, servidor) y la impresión del navegador.

/** Categorías que agrupan cosas distintas: no aportan al nombre ("Beb. Coca-Cola" no ayuda). */
const GENERIC = new Set([
    'bebida', 'bebidas', 'postre', 'postres', 'otro', 'otros', 'extra', 'extras', 'complemento', 'complementos',
    'combo', 'combos', 'paquete', 'paquetes', 'promocion', 'promociones', 'varios', 'general', 'especial', 'especiales',
    'desayuno', 'desayunos', 'comida', 'comidas', 'antojito', 'antojitos', 'entrada', 'entradas', 'menu', 'adicional', 'adicionales',
])

/** Abreviaturas conocidas (por raíz en singular). */
const KNOWN: Record<string, string> = {
    hamburguesa: 'Hamb.',
    quesadilla: 'Qsdlla.',
    malteada: 'Malt.',
    ensalada: 'Ensal.',
    hotdog: 'Hot dog',
    baguette: 'Bagt.',
    torta: 'Torta',
    pizza: 'Pizza',
    alita: 'Alitas',
    boneless: 'Boneless',
    refresco: 'Refr.',
    cafe: 'Cafe',
    licuado: 'Licdo.',
    sincronizada: 'Sincr.',
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

/** "hamburguesas" → "hamburguesa", "tacos" → "taco", "papas" → "papa". */
function singular(word: string): string {
    if (word.length > 4 && /[^aeiou]es$/.test(word) && !/(ces|ses)$/.test(word)) return word.slice(0, -2)
    if (word.length > 3 && word.endsWith('s')) return word.slice(0, -1)
    return word
}

function abbreviate(category: string): string {
    const clean = category.trim().replace(/\s+/g, ' ')
    const key = norm(clean).replace(/[^a-z ]/g, '')
    const compact = key.replace(/ /g, '')
    const known = KNOWN[singular(compact)] || KNOWN[singular(key.split(' ')[0] || '')]
    if (known) return known
    if (clean.length <= 8) return clean.charAt(0).toUpperCase() + clean.slice(1)
    const first = clean.split(' ')[0]
    if (first.length <= 6) return first.charAt(0).toUpperCase() + first.slice(1)
    return first.charAt(0).toUpperCase() + first.slice(1, 4) + '.'
}

/**
 * @param name      nombre del producto (snapshot de la venta)
 * @param category  nombre de su categoría (o null si no tiene / ya no existe)
 */
export function ticketItemName(name: string, category: string | null | undefined): string {
    const product = String(name || '').trim()
    const cat = String(category || '').trim()
    if (!product || !cat) return product
    const nCat = norm(cat)
    if (GENERIC.has(nCat) || GENERIC.has(nCat.split(' ')[0])) return product
    const nName = norm(product)
    // Si el nombre ya dice la categoría ("Quesadilla de queso", "Orden de tacos") no se repite.
    // Se compara con la palabra principal (la primera): "Hamburguesas clásicas" → "hamburguesa".
    const stem = singular(nCat.split(/\s+/)[0] || '')
    if (stem.length >= 3 && nName.includes(stem.length > 5 ? stem.slice(0, stem.length - 1) : stem)) return product
    // "A la francesa" → "Papas a la francesa"
    const rest = /^(a|al|de|del|con|sin|la|el|los|las|en)(\s|$)/i.test(product) ? product.charAt(0).toLowerCase() + product.slice(1) : product
    return `${abbreviate(cat)} ${rest}`
}
