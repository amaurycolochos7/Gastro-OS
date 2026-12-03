// Menú que ve el bot: solo lo que HOY se ofrece por WhatsApp. Los precios salen de aquí (de la base), nunca de la IA.
import type { BotSettings, Menu, MenuCategory, MenuProduct } from './types'

export type MenuRow = {
    id: string
    name: string
    price: number | string
    description: string | null
    category_id: string | null
    active: boolean | null
}
export type CategoryRow = { id: string; name: string; position: number | null; active: boolean | null }

const NO_CATEGORY = 'Otros'

/** Arma el menú del bot a partir de las filas de productos y categorías. Puro (sin base de datos). */
export function buildMenu(products: MenuRow[], categories: CategoryRow[], settings: Pick<BotSettings, 'offProductIds' | 'offCategoryIds'>): Menu {
    const cats = [...categories].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name))
    const catById = new Map(cats.map(c => [c.id, c]))
    const offProducts = new Set(settings.offProductIds)
    const offCategories = new Set(settings.offCategoryIds)

    const order = new Map<string | null, number>(cats.map((c, i) => [c.id, i]))
    const sorted = products
        .filter(p => p.active !== false)
        .sort((a, b) =>
            (order.get(a.category_id) ?? 999) - (order.get(b.category_id) ?? 999) || a.name.localeCompare(b.name))

    const groups = new Map<string | null, MenuCategory>()
    const available: MenuProduct[] = []
    const unavailableNames: string[] = []
    let n = 0
    for (const p of sorted) {
        const cat = p.category_id ? catById.get(p.category_id) : undefined
        const off = offProducts.has(p.id) || (p.category_id ? offCategories.has(p.category_id) : false) || cat?.active === false
        if (off) { unavailableNames.push(p.name); continue }
        n += 1
        const key = cat ? cat.id : null
        let group = groups.get(key)
        if (!group) {
            group = { code: `C${groups.size + 1}`, id: key, name: cat?.name || NO_CATEGORY, products: [] }
            groups.set(key, group)
        }
        const product: MenuProduct = {
            id: p.id,
            code: `P${n}`,
            name: p.name.trim(),
            price: Math.round(Number(p.price) * 100) / 100,
            description: (p.description || '').replace(/\s+/g, ' ').trim().slice(0, 90),
            categoryName: group.name,
            categoryCode: group.code,
        }
        group.products.push(product)
        available.push(product)
    }
    return {
        categories: [...groups.values()],
        available,
        unavailableNames,
        byId: new Map(available.map(p => [p.id, p])),
        byCode: new Map(available.map(p => [p.code, p])),
    }
}

/** Lee el menú del negocio con el cliente de servicio. */
export async function loadMenu(
    db: { from: (t: string) => any }, // eslint-disable-line @typescript-eslint/no-explicit-any -- cliente de Supabase
    businessId: string,
    settings: Pick<BotSettings, 'offProductIds' | 'offCategoryIds'>,
): Promise<Menu> {
    const [{ data: products }, { data: categories }] = await Promise.all([
        db.from('products').select('id, name, price, description, category_id, active').eq('business_id', businessId).is('deleted_at', null).limit(400),
        db.from('categories').select('id, name, position, active').eq('business_id', businessId),
    ])
    return buildMenu((products || []) as MenuRow[], (categories || []) as CategoryRow[], settings)
}
