// Límite de intentos en el servidor. Se guarda en la base (sobrevive despliegues y varias instancias);
// si la función aún no existe o la base no responde, cuenta en memoria como antes.
import { createHash } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'

const memory = new Map<string, number[]>()

function inMemory(keys: string[], windowMs: number, add: boolean): number {
    const now = Date.now()
    let max = 0
    for (const k of keys) {
        const list = (memory.get(k) || []).filter((t) => now - t < windowMs)
        max = Math.max(max, list.length)
        if (add) list.push(now)
        if (list.length) memory.set(k, list)
        else memory.delete(k)
    }
    return max
}

/** Intentos vigentes (el mayor entre las claves). Con `add` registra uno más. */
export async function rateLimit(keys: string[], windowMs: number, add: boolean): Promise<number> {
    const hashed = keys.map((k) => createHash('sha256').update(k).digest('hex'))
    try {
        const { data, error } = await createAdminClient().rpc('rate_limit', { p_keys: hashed, p_window_seconds: Math.ceil(windowMs / 1000), p_add: add })
        if (!error && typeof data === 'number') return data
    } catch { /* se cuenta en memoria */ }
    return inMemory(hashed, windowMs, add)
}

/**
 * IP de quien llama. El proxy (Traefik) AGREGA la real al final de x-forwarded-for; lo que venga antes
 * lo pudo escribir el propio cliente.
 */
export function clientIp(request: Request): string {
    const chain = (request.headers.get('x-forwarded-for') || '').split(',').map((s) => s.trim()).filter(Boolean)
    return chain[chain.length - 1] || request.headers.get('x-real-ip') || 'sin-ip'
}
