// Textos de los avisos automáticos. Se usan en el servidor (worker) y en la pantalla de
// ajustes (vista previa), así que no importa nada del servidor.

export type WaKind = 'summary' | 'ready' | 'dispatched' | 'receipt'

export const WA_KINDS: { kind: WaKind; title: string; when: string }[] = [
    { kind: 'summary', title: 'Resumen del pedido', when: 'Al levantar el pedido con teléfono' },
    { kind: 'ready', title: 'Pedido listo', when: 'Pedido para llevar: cuando cocina lo marca como Lista' },
    { kind: 'dispatched', title: 'Ya va en camino', when: 'Pedido a domicilio: al tocar «Ya salió»' },
    { kind: 'receipt', title: 'Ticket de compra', when: 'Al finalizar la orden: se manda la imagen del ticket con este texto' },
]

export const DEFAULT_TEMPLATES: Record<WaKind, string> = {
    summary: [
        'Hola {cliente} 👋',
        'Recibimos tu pedido en *{negocio}*.',
        '',
        '*Folio:* {folio}',
        '{productos}',
        '*Total:* {total}',
        '',
        '{siguiente}',
    ].join('\n'),
    ready: [
        '¡{cliente}, tu pedido *{folio}* está listo! 🎉',
        'Ya puedes pasar por él a *{sucursal}*.',
    ].join('\n'),
    dispatched: [
        '¡{cliente}, tu pedido *{folio}* ya va en camino! 🛵',
        'Llega en unos minutos. Gracias por pedir en *{negocio}*.',
    ].join('\n'),
    receipt: [
        '¡Gracias por tu preferencia, {cliente}! 🧾',
        'Te enviamos el ticket de tu compra en *{negocio}*.',
        '',
        '¡Esperamos verte pronto!',
    ].join('\n'),
}

export const TEMPLATE_VARS: { key: string; label: string }[] = [
    { key: '{cliente}', label: 'Nombre del cliente' },
    { key: '{negocio}', label: 'Nombre del negocio' },
    { key: '{sucursal}', label: 'Sucursal donde se recoge (o el negocio si solo hay una)' },
    { key: '{folio}', label: 'Folio del pedido' },
    { key: '{productos}', label: 'Lista de productos (solo resumen)' },
    { key: '{total}', label: 'Total' },
    { key: '{siguiente}', label: 'Qué sigue (listo / en camino)' },
]

export type ServiceType = 'dine_in' | 'takeaway' | 'delivery'

export interface RenderData {
    customerName: string | null
    businessName: string
    /** Sucursal del pedido; solo si el negocio tiene varias (null con una sola). */
    branchName?: string | null
    folio: string
    serviceType: ServiceType
    total: number
    items: { name: string; quantity: number; price: number; notes?: string | null }[]
}

const money = (n: number) =>
    n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2 })

const NEXT_STEP: Record<ServiceType, string> = {
    takeaway: 'Te avisamos por aquí cuando esté listo para recoger.',
    delivery: 'Te avisamos por aquí cuando salga a tu domicilio.',
    dine_in: '¡Gracias por tu visita!',
}

/** Quita {cliente} sin dejar huecos: "Hola {cliente} 👋" → "Hola 👋", "¡{cliente}, tu pedido" → "¡Tu pedido". */
function withoutName(template: string): string {
    return template
        .replace(/¡\{cliente\},\s*(\S)/g, (_, c: string) => `¡${c.toUpperCase()}`)
        .replace(/\{cliente\},\s*/g, '')
        .replace(/ \{cliente\}/g, '')
        .replace(/\{cliente\}/g, '')
}

/** Arma el texto final con los datos del pedido. */
export function renderTemplate(template: string, d: RenderData): string {
    const name = (d.customerName ?? '').trim()
    const productos = d.items
        .map(i => `• ${i.quantity}× ${i.name} — ${money(i.price * i.quantity)}${i.notes ? `\n   _${i.notes}_` : ''}`)
        .join('\n')
    const branch = (d.branchName ?? '').trim()
    const next = d.serviceType === 'takeaway' && branch
        ? `Pasa a recogerlo en *${branch}*. Te avisamos por aquí cuando esté listo.`
        : NEXT_STEP[d.serviceType] ?? ''
    const vars: Record<string, string> = {
        '{cliente}': name,
        '{negocio}': d.businessName,
        '{sucursal}': branch || d.businessName,
        '{folio}': d.folio,
        '{productos}': productos,
        '{total}': money(d.total),
        '{siguiente}': next,
    }
    let out = name ? template : withoutName(template)
    for (const [k, v] of Object.entries(vars)) out = out.split(k).join(v)
    return out.replace(/\n{3,}/g, '\n\n').trim()
}

/** Mensaje "¿con cuánto vas a pagar?" (pedido a domicilio): el repartidor lleva el cambio. */
export function renderAskChange(d: { customerName: string | null; businessName: string; folio: string; total: number }): string {
    const name = (d.customerName ?? '').trim()
    return [
        name ? `Hola ${name} 👋` : 'Hola 👋',
        `Tu pedido *${d.folio}* de *${d.businessName}* es de *${money(d.total)}*.`,
        '',
        '¿Con cuánto vas a pagar? Así el repartidor te lleva el cambio exacto 🛵',
    ].join('\n')
}

/** Pedido a domicilio ya preparado, todavía sin salir: se le avisa que pronto sale (botón del POS). */
export function renderReadyDelivery(d: { customerName: string | null; businessName: string; folio: string }): string {
    const name = (d.customerName ?? '').trim()
    return [
        name ? `¡${name}, tu pedido *${d.folio}* ya está listo! 🎉` : `¡Tu pedido *${d.folio}* ya está listo! 🎉`,
        `Te avisamos en cuanto salga hacia tu domicilio 🛵`,
        `Gracias por pedir en *${d.businessName}*.`,
    ].join('\n')
}

export const SAMPLE_DATA: RenderData = {
    customerName: 'Juan',
    businessName: 'Mi negocio',
    branchName: 'Sucursal Centro',
    folio: 'GOS-0042',
    serviceType: 'delivery',
    total: 285,
    items: [
        { name: 'Hamburguesa clásica', quantity: 2, price: 110 },
        { name: 'Papas grandes', quantity: 1, price: 65, notes: 'sin sal' },
    ],
}
