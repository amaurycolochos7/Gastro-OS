// Impresión — lógica del servidor compartida por /api/print/* (panel) y /api/print-agent/* (agente).
// Todo va con la service role (RLS no deja a los clientes tocar print_*), así que CADA consulta
// filtra por business_id a mano.
import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getAuthUser } from '@/lib/supabase/auth-user'
import { buildTicketDoc, resolvePrintSettings, toEscPos, type PrintSettings, type TicketDoc, type TicketInput } from './ticket'

// El agente hace long-polling (la consulta espera hasta ~10 s) y luego pausa ~3 s, así que su
// latido llega cada ~13 s: con 30 s de margen no se marca "desconectado" por error.
export const AGENT_ONLINE_MS = 30_000
const MAX_PENDING = 50
export const KEY_PREFIX = 'gop_'

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
export const newAgentKey = () => `${KEY_PREFIX}${crypto.randomBytes(24).toString('base64url')}`

export const jsonError = (error: string, status = 400) => NextResponse.json({ error }, { status })

// ── Quién llama (panel) ──────────────────────────────────────────────────────

export type Member = { userId: string; businessId: string; businessName: string; role: string; isAdmin: boolean }

/** Miembro activo de un negocio (cualquier rol puede imprimir; ajustes y clave: dueño o admin). */
export async function requireMember(): Promise<Member | null> {
    const supabase = await createClient()
    // JWT verificado localmente (sin viaje a GoTrue): ver lib/supabase/auth-user.ts
    const user = await getAuthUser(supabase)
    if (!user) return null
    const { data: m } = await supabase
        .from('business_memberships')
        .select('business_id, role, businesses(name)')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .single()
    if (!m) return null
    const business = m.businesses as unknown as { name: string } | null
    return {
        userId: user.id, businessId: m.business_id, businessName: business?.name || '',
        role: m.role, isAdmin: m.role === 'OWNER' || m.role === 'ADMIN',
    }
}

// ── Ajustes ──────────────────────────────────────────────────────────────────

export async function getSettings(businessId: string): Promise<PrintSettings> {
    const { data } = await createAdminClient().from('print_settings').select('settings').eq('business_id', businessId).maybeSingle()
    return resolvePrintSettings(data?.settings)
}

// ── Agente ───────────────────────────────────────────────────────────────────

type AgentRow = {
    id: string; business_id: string; name: string | null; key_prefix: string; printer_name: string | null
    agent_version: string | null; last_seen_at: string | null; revoked_at: string | null
}

export function publicAgent(a: AgentRow | null) {
    if (!a) return null
    const seen = a.last_seen_at ? new Date(a.last_seen_at).getTime() : 0
    return {
        id: a.id, name: a.name, key_prefix: a.key_prefix, last_seen_at: a.last_seen_at,
        printer_name: a.printer_name, agent_version: a.agent_version,
        connected: !!seen && Date.now() - seen < AGENT_ONLINE_MS,
    }
}

export async function currentAgent(businessId: string): Promise<AgentRow | null> {
    const { data } = await createAdminClient()
        .from('print_agents')
        .select('id, business_id, name, key_prefix, printer_name, agent_version, last_seen_at, revoked_at')
        .eq('business_id', businessId)
        .is('revoked_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
    return (data as AgentRow | null) ?? null
}

// Límite por clave: 120 peticiones por minuto (el agente hace ~20). En memoria: basta con una instancia.
const hits = new Map<string, { n: number; since: number }>()
function rateLimited(keyHash: string): boolean {
    const now = Date.now()
    const h = hits.get(keyHash)
    if (!h || now - h.since > 60_000) { hits.set(keyHash, { n: 1, since: now }); return false }
    h.n += 1
    return h.n > 120
}

/** Valida el header x-print-key. Devuelve el agente o una respuesta de error lista. */
export async function agentFromRequest(request: Request): Promise<{ agent: AgentRow } | { error: NextResponse }> {
    const key = request.headers.get('x-print-key')
    if (!key || !key.startsWith(KEY_PREFIX) || key.length > 100) return { error: jsonError('Clave del agente inválida', 401) }
    const hash = sha256(key)
    if (rateLimited(hash)) return { error: jsonError('Demasiadas peticiones', 429) }
    const db = createAdminClient()
    const { data: agent } = await db
        .from('print_agents')
        .select('id, business_id, name, key_prefix, printer_name, agent_version, last_seen_at, revoked_at, businesses(deleted_at)')
        .eq('key_hash', hash)
        .maybeSingle()
    const business = agent?.businesses as unknown as { deleted_at: string | null } | null
    if (!agent || agent.revoked_at || business?.deleted_at) return { error: jsonError('Clave del agente inválida o revocada', 401) }
    return { agent: agent as unknown as AgentRow }
}

// ── Trabajos ─────────────────────────────────────────────────────────────────

type JobRow = {
    id: string; order_id: string | null; kind: string; status: string; copies: number; attempts: number
    error: string | null; title: string | null; created_at: string; printed_at: string | null
}

export const JOB_COLUMNS = 'id, order_id, kind, status, copies, attempts, error, title, created_at, printed_at'
export const publicJob = (j: JobRow) => ({
    id: j.id, order_id: j.order_id, kind: j.kind, status: j.status, copies: j.copies, attempts: j.attempts,
    error: j.error, title: j.title, created_at: j.created_at, printed_at: j.printed_at,
})

export class QueueFullError extends Error {}

export async function pendingJobsCount(businessId: string): Promise<number> {
    const { count } = await createAdminClient()
        .from('print_jobs')
        .select('id', { count: 'exact', head: true })
        .eq('business_id', businessId)
        .in('status', ['pending', 'printing'])
    return count ?? 0
}

export async function enqueue(opts: {
    member: Member; kind: 'ticket' | 'test'; doc: TicketDoc; settings: PrintSettings
    orderId?: string | null; title: string; copies?: number
    /** Ya consultados por quien llama (en paralelo): evita repetir esas consultas. */
    agent?: AgentRow | null; pendingCount?: number
}) {
    const db = createAdminClient()
    const count = opts.pendingCount ?? await pendingJobsCount(opts.member.businessId)
    if (count >= MAX_PENDING) {
        throw new QueueFullError('Hay demasiados tickets en espera. Revisa que la impresora esté conectada.')
    }
    const payload = Buffer.from(toEscPos(opts.doc, { accents: opts.settings.accents, cut: 'full' })).toString('base64')
    const { data: job, error } = await db
        .from('print_jobs')
        .insert({
            business_id: opts.member.businessId,
            order_id: opts.orderId ?? null,
            kind: opts.kind,
            status: 'pending',
            copies: Math.min(3, Math.max(1, Math.round(Number(opts.copies) || opts.settings.copies || 1))),
            title: opts.title.slice(0, 120) || null,
            payload_b64: payload,
            created_by: opts.member.userId,
        })
        .select(JOB_COLUMNS)
        .single()
    if (error || !job) throw new Error(error?.message || 'No se pudo encolar el ticket')
    // Despierta al agente que está esperando en /api/print-agent/poll: imprime al instante.
    notifyPrintJob(opts.member.businessId)
    const agent = publicAgent(opts.agent !== undefined ? opts.agent : await currentAgent(opts.member.businessId))
    return { job: publicJob(job as JobRow), agent_configured: !!agent, agent_connected: !!agent?.connected }
}

// ── Datos del ticket ─────────────────────────────────────────────────────────

/**
 * Trae la orden con lo que necesita el ticket, SOLO si es del negocio de quien llama.
 * Orden, productos y pagos van en paralelo (los tres filtran por business_id, así que nada
 * ajeno se filtra aunque la orden no exista; en ese caso devuelve null).
 */
export async function loadTicketData(member: Member, orderId: string): Promise<Omit<TicketInput, 'settings'> | null> {
    const db = createAdminClient()
    const [{ data: order }, { data: items }, { data: payments }] = await Promise.all([
        db.from('orders')
            .select('id, folio, created_at, service_type, table_number, customer_name, customer_phone, subtotal_snapshot, discount_amount, discount_reason, total_snapshot, status, delivery_address, delivery_reference, pay_with')
            .eq('id', orderId)
            .eq('business_id', member.businessId)
            .is('deleted_at', null)
            .maybeSingle(),
        db.from('order_items').select('name_snapshot, quantity, price_snapshot, notes, products(categories(name))').eq('order_id', orderId).eq('business_id', member.businessId),
        db.from('payments').select('amount, method, paid_at').eq('order_id', orderId).eq('business_id', member.businessId)
            .eq('status', 'paid').is('deleted_at', null).order('paid_at'),
    ])
    if (!order) return null
    return {
        businessName: member.businessName,
        order,
        items: (items ?? []).map(i => ({
            name: i.name_snapshot, quantity: Number(i.quantity), price: Number(i.price_snapshot), notes: i.notes,
            // Categoría actual del producto (para "Hamb. Grande"); null si el producto ya no existe.
            category: (i.products as unknown as { categories: { name: string } | null } | null)?.categories?.name ?? null,
        })),
        payments: (payments ?? []).map(p => ({ amount: Number(p.amount), method: p.method, paid_at: p.paid_at })),
    }
}

export async function loadTicketInput(member: Member, orderId: string, settings: PrintSettings): Promise<TicketInput | null> {
    const data = await loadTicketData(member, orderId)
    return data ? { ...data, settings } : null
}

// ── Aviso en memoria: "hay trabajo nuevo" ───────────────────────────────────
// El poll del agente espera aquí en vez de contestar "nada" y volver a preguntar en 3 s.
// Va en globalThis porque cada ruta de la API puede tener su propia copia de este módulo.
type Waiters = Map<string, Set<() => void>>
const g = globalThis as unknown as { __gastroPrintWaiters?: Waiters }
const waiters: Waiters = g.__gastroPrintWaiters ?? (g.__gastroPrintWaiters = new Map())

export function notifyPrintJob(businessId: string) {
    const set = waiters.get(businessId)
    if (!set) return
    for (const wake of Array.from(set)) wake()
}

/** Espera hasta `ms`, hasta que se encole un trabajo del negocio o hasta que el agente corte. */
export function waitForPrintJob(businessId: string, ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        let set = waiters.get(businessId)
        if (!set) { set = new Set(); waiters.set(businessId, set) }
        const done = () => {
            clearTimeout(timer)
            signal?.removeEventListener('abort', done)
            const cur = waiters.get(businessId)
            if (cur) { cur.delete(done); if (cur.size === 0) waiters.delete(businessId) }
            resolve()
        }
        const timer = setTimeout(done, Math.max(0, ms))
        set.add(done)
        if (signal) {
            if (signal.aborted) done()
            else signal.addEventListener('abort', done)
        }
    })
}

export { buildTicketDoc }
