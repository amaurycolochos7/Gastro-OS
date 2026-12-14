/**
 * `fetch` del cliente de Auth en el SERVIDOR: junta las renovaciones de sesión repetidas.
 *
 * Cuando el access token (1 h) vence, la pantalla que abre el cajero dispara de golpe varias peticiones al
 * servidor (la página, los enlaces del menú que Next precarga, las consultas /api). Cada una pasa por el
 * middleware y cada una renovaba la sesión por su cuenta con el MISMO refresh token. El servidor de Auth
 * rota ese token en cada renovación, así que quedaban varias respuestas distintas compitiendo por las
 * cookies del navegador: si ganaba una ya revocada, la siguiente renovación fallaba y la app mandaba a
 * iniciar sesión «de la nada» (en Safari 12 del iPad, además, las respuestas llegan en cualquier orden).
 *
 * Aquí, si ya hay una renovación en curso (o terminó hace unos segundos) con ese refresh token, las demás
 * peticiones reciben esa misma respuesta en vez de pedir otra. Solo toca `grant_type=refresh_token`.
 * Vive en memoria del proceso (igual que el JWKS de auth-user.ts); no guarda nada en disco.
 */

type Saved = { status: number; statusText: string; headers: [string, string][]; body: string }

const REUSE_MS = 20_000
const inflight = new Map<string, { at: number; done: boolean; promise: Promise<Saved> }>()

function sweep() {
    const now = Date.now()
    inflight.forEach((v, k) => { if (v.done && now - v.at > REUSE_MS) inflight.delete(k) })
}

const rebuild = (s: Saved) => new Response(s.status === 204 || s.status === 304 ? null : s.body, {
    status: s.status, statusText: s.statusText, headers: s.headers,
})

export function dedupAuthFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    try {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.indexOf('/auth/v1/token') < 0 || url.indexOf('grant_type=refresh_token') < 0 || typeof init?.body !== 'string') {
            return fetch(input, init)
        }
        const rt = (JSON.parse(init.body) as { refresh_token?: unknown }).refresh_token
        if (typeof rt !== 'string' || !rt) return fetch(input, init)

        sweep()
        const hit = inflight.get(rt)
        if (hit) return hit.promise.then(rebuild)

        const entry = {
            at: Date.now(),
            done: false,
            promise: fetch(input, init).then(async (res) => {
                const saved: Saved = {
                    status: res.status,
                    statusText: res.statusText,
                    headers: Array.from(res.headers.entries()),
                    body: await res.text(),
                }
                entry.done = true
                entry.at = Date.now()
                // Un error no se reutiliza: la siguiente petición lo intenta de nuevo.
                if (res.status !== 200) inflight.delete(rt)
                return saved
            }, (err) => {
                inflight.delete(rt)
                throw err
            }),
        }
        inflight.set(rt, entry)
        return entry.promise.then(rebuild)
    } catch {
        return fetch(input, init)
    }
}
