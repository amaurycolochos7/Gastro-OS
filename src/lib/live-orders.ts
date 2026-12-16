// Recargas parciales de órdenes en vivo (POS y Cocina): un aviso vuelve a leer solo las órdenes que
// cambiaron; al reconectar se compara `updated_at` y se traen únicamente las distintas.

export type Stamped = { id: string; updated_at?: string | null }

/** Qué hay que volver a leer (`changed`) y qué ya no está (`removed`), comparando con el servidor. */
export function diffStamps(have: Stamped[], server: Stamped[]): { changed: string[]; removed: string[] } {
    const mine = new Map(have.map((o) => [o.id, o.updated_at ?? null]))
    const changed: string[] = []
    for (const o of server) {
        if (mine.get(o.id) !== (o.updated_at ?? null) || !mine.has(o.id)) changed.push(o.id)
        mine.delete(o.id)
    }
    return { changed, removed: Array.from(mine.keys()) }
}

/** Sustituye en `list` las órdenes `ids` por las recién leídas (las que ya no vienen, salen). */
export function mergeById<T extends { id: string; created_at: string }>(list: T[], ids: string[], fresh: T[], newestFirst: boolean): T[] {
    const touched = new Set(ids)
    const next = list.filter((o) => !touched.has(o.id)).concat(fresh)
    return next.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0) * (newestFirst ? -1 : 1))
}

/** Junta los avisos que llegan casi a la vez en una sola lectura. */
export function createBatcher(run: (ids: string[]) => void, ms = 300) {
    let ids = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | null = null
    return {
        add(id: string) {
            ids.add(id)
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => { const all = Array.from(ids); ids = new Set(); timer = null; run(all) }, ms)
        },
        stop() { if (timer) clearTimeout(timer); timer = null },
    }
}
