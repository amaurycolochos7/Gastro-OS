import { NextResponse } from 'next/server'
import { requireActiveMember } from '@/lib/whatsapp/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import type { VoiceDraft, VoiceItem, VoiceServiceType } from '@/lib/pos/voice-order'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * Dictado del POS · paso 2: convierte lo transcrito en un pedido usando IA (OpenAI) y el MENÚ del
 * negocio. La respuesta tiene formato fijo (JSON Schema estricto): solo puede elegir productos del
 * menú. Si la IA no está configurada o falla, el navegador usa el intérprete local (reglas).
 *
 * Entorno: OPENAI_API_KEY y opcional OPENAI_MODEL (por defecto gpt-4o-mini).
 * Body: { text }. Respuesta: { draft } | { error }
 */
const TIMEOUT_MS = 20_000
const MAX_TEXT = 3000

const SYSTEM = `Eres quien toma pedidos dictados en un restaurante de México. Recibes la TRANSCRIPCIÓN automática de lo que dictó el cajero (puede traer errores del reconocimiento de voz: palabras mal escritas, nombres partidos, números en palabras, poca puntuación) y el MENÚ con códigos. Devuelve el pedido estructurado.

Reglas:
1. Productos: usa SOLO códigos del menú. Relaciona por significado y por cómo suena ("crisco" → "Crisscot"; "hamburguesas grandes" → la Grande de Hamburguesa; "una coca" → Coca-Cola). Si solo un producto encaja, elígelo en product_id. Deja product_id vacío solo si de verdad hay varios posibles, y ponlos en options.
2. Cantidades: respeta lo dicho. Si un grupo trae variaciones por unidad ("5 hamburguesas, una sin cebolla, otra sin piña y las demás con todo"), sepáralo en líneas: cada variación con su cantidad y el resto en otra línea con sus notas; la suma debe dar el total dicho. Una línea sin variación lleva notes vacío.
3. Correcciones habladas ("no, mejor tres", "a esa quítale la cebolla"): aplica solo la última versión.
4. notes: SOLO cambios al producto que se dijeron (sin cebolla, con todo, extra queso, bien dorada), cortos y en minúsculas. No inventes notas. Palabras como "unas", "unos", "de", "la" no son notas. Nunca pongas ahí nombre, teléfono, dirección, pago ni tipo de servicio.
5. heard: el fragmento de la transcripción que corresponde a esa línea.
6. service_type: "delivery" si hay dirección o dicen a domicilio / llevar a su casa / enviar; "takeaway" si pasan a recoger o es para llevar sin dirección; "dine_in" si es para comer aquí o mencionan mesa; "unknown" si no se dice.
7. table: "Mesa N" donde N es SOLO el número dicho justo después de "mesa" ("mesa cuatro dos dobles" → Mesa 4 y luego 2 dobles). Vacío si no hay mesa.
8. customer_name: nombre de la persona con mayúscula inicial, tal como se dijo.
9. phone: un teléfono de México tiene 10 dígitos. Cada dígito dicho en palabra es UN dígito ("nueve seis uno ocho" → "9618"); "cero" es 0. No agregues ni repitas dígitos. Quita un 52 inicial solo si hay 12. Si faltan dígitos, pon los que se oyeron.
10. address: calle y número, colonia o barrio, o "casa de …" (todo lo que ubica el lugar). reference: solo señas extra para encontrarla (frente a, por donde vive, color de la casa…). Vacío si no se dice.
11. pay_with: con cuánto pagará ("paga con uno de 500" o "con quinientos" → 500); 0 si no lo dicen.
12. unrecognized: SOLO productos pedidos que no existen en el menú. Nunca pongas ahí números, montos, nombres, direcciones ni cosas ya usadas.
No inventes nada que no esté en la transcripción.

Ejemplo (con un menú que tiene P1 Hamburguesa Grande, P2 Hamburguesa Sencilla, P5 Bebidas Coca-Cola):
Transcripción: "mesa tres dos grandes una sin cebolla y una coca"
Resultado: table "Mesa 3", service_type "dine_in"; items: {P1, 1, "sin cebolla"}, {P1, 1, ""}, {P5, 1, ""}.`

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

const hits = new Map<string, number[]>()
function allowed(businessId: string): boolean {
    const now = Date.now()
    const recent = (hits.get(businessId) || []).filter((t) => now - t < 60_000)
    if (recent.length >= 40) { hits.set(businessId, recent); return false }
    recent.push(now)
    hits.set(businessId, recent)
    return true
}

type AiItem = { product_id: string; options: string[]; quantity: number; notes: string; heard: string }
type AiOrder = {
    items: AiItem[]
    service_type: 'dine_in' | 'takeaway' | 'delivery' | 'unknown'
    customer_name: string
    table: string
    phone: string
    address: string
    reference: string
    pay_with: number
    unrecognized: string[]
}

export async function POST(request: Request) {
    const member = await requireActiveMember()
    if (!member) return json({ error: 'Tu sesión terminó. Vuelve a entrar.' }, 401)
    const key = process.env.OPENAI_API_KEY?.trim()
    if (!key) return json({ error: 'not-configured' }, 503)
    if (!allowed(member.businessId)) return json({ error: 'Demasiados dictados seguidos. Espera un momento.' }, 429)

    const body = await request.json().catch(() => ({})) as { text?: unknown }
    const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : ''
    if (!text) return json({ error: 'No hay texto para interpretar.' }, 400)

    // Menú del negocio con códigos cortos (P1, P2…): menos texto y menos errores que los UUID
    const db = createAdminClient()
    const [{ data: products }, { data: categories }] = await Promise.all([
        db.from('products').select('id, name, price, category_id, active').eq('business_id', member.businessId).is('deleted_at', null).limit(300),
        db.from('categories').select('id, name').eq('business_id', member.businessId),
    ])
    const catName = new Map((categories || []).map((c) => [c.id as string, c.name as string]))
    const menu = (products || []).filter((p) => p.active !== false)
    if (!menu.length) return json({ error: 'El menú está vacío.' }, 422)
    const codeToId = new Map<string, string>()
    const lines = menu.map((p, i) => {
        const code = `P${i + 1}`
        codeToId.set(code, p.id as string)
        return `${code} | ${p.category_id ? catName.get(p.category_id as string) || 'Sin categoría' : 'Sin categoría'} | ${p.name} | $${Number(p.price).toFixed(2)}`
    })
    const codes = Array.from(codeToId.keys())

    const schema = {
        type: 'object',
        additionalProperties: false,
        required: ['items', 'service_type', 'customer_name', 'table', 'phone', 'address', 'reference', 'pay_with', 'unrecognized'],
        properties: {
            items: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['product_id', 'options', 'quantity', 'notes', 'heard'],
                    properties: {
                        product_id: { type: 'string', enum: [...codes, ''] },
                        options: { type: 'array', items: { type: 'string', enum: codes } },
                        quantity: { type: 'integer' },
                        notes: { type: 'string' },
                        heard: { type: 'string' },
                    },
                },
            },
            service_type: { type: 'string', enum: ['dine_in', 'takeaway', 'delivery', 'unknown'] },
            customer_name: { type: 'string' },
            table: { type: 'string' },
            phone: { type: 'string' },
            address: { type: 'string' },
            reference: { type: 'string' },
            pay_with: { type: 'number' },
            unrecognized: { type: 'array', items: { type: 'string' } },
        },
    }

    let order: AiOrder
    try {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
                temperature: 0,
                messages: [
                    { role: 'system', content: SYSTEM },
                    { role: 'user', content: `MENÚ (código | categoría | producto | precio):\n${lines.join('\n')}\n\nTRANSCRIPCIÓN:\n${text}` },
                ],
                response_format: { type: 'json_schema', json_schema: { name: 'pedido', strict: true, schema } },
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
            cache: 'no-store',
        })
        if (!res.ok) {
            console.error('[voz/ia] OpenAI respondió', res.status)
            return json({ error: 'ai-failed' }, 502)
        }
        const data = await res.json() as { choices?: { message?: { content?: string; refusal?: string | null } }[] }
        const content = data.choices?.[0]?.message?.content
        if (!content) return json({ error: 'ai-failed' }, 502)
        order = JSON.parse(content) as AiOrder
    } catch (e) {
        console.error('[voz/ia] error', (e as Error)?.name || 'desconocido')
        return json({ error: 'ai-failed' }, 504)
    }

    // A la forma del borrador de la vista previa (solo ids reales del menú)
    const toId = (c: string) => codeToId.get(c) || null
    const items: VoiceItem[] = (order.items || [])
        .filter((it) => Number.isFinite(it.quantity) && it.quantity > 0)
        .map((it) => {
            const opts = (it.options || []).map(toId).filter((x): x is string => !!x)
            // Una sola opción posible = ese producto
            const productId = it.product_id ? toId(it.product_id) : opts.length === 1 ? opts[0] : null
            const alternatives = productId ? [] : opts
            return {
                productId,
                quantity: Math.min(99, Math.round(it.quantity)),
                notes: (it.notes || '').trim().replace(/^./, (c) => c.toUpperCase()),
                heard: (it.heard || '').trim(),
                alternatives,
            }
        })
        .filter((it) => it.productId || it.alternatives.length)
    const service: VoiceServiceType | null = order.service_type === 'unknown' ? null : order.service_type
    let phone = String(order.phone || '').replace(/\D/g, '')
    if (phone.length === 12 && phone.startsWith('52')) phone = phone.slice(2)
    const draft: VoiceDraft = {
        items,
        serviceType: service,
        customerName: (order.customer_name || '').trim(),
        table: (order.table || '').trim(),
        phone,
        address: (order.address || '').trim(),
        reference: (order.reference || '').trim(),
        payWith: order.pay_with && order.pay_with > 0 ? Math.round(order.pay_with * 100) / 100 : null,
        unrecognized: (order.unrecognized || []).map((u) => String(u).trim()).filter(Boolean).slice(0, 10),
    }
    return json({ draft, source: 'ai' })
}
