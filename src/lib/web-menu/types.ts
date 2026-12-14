// Tipos compartidos del menú en línea (servidor y página). Sin imports del servidor.

export type WebExtra = { id: string; name: string; price: number }
export type WebProduct = { id: string; name: string; price: number; description: string }
export type WebCategory = { id: string; name: string; products: WebProduct[]; extras: WebExtra[] }
/** Un lugar donde se puede recoger (sucursal). */
export type WebPlace = { id: string; name: string; info: string }

export type PublicMenu = {
    slug: string
    businessName: string
    logo: string | null
    /** Cuando se manda el pedido se abre este chat de WhatsApp (52 + 10 dígitos). null = el negocio aún no vincula WhatsApp. */
    whatsapp: string | null
    delivery: boolean
    pickup: boolean
    places: WebPlace[]
    categories: WebCategory[]
    /** null = sin horario. closed = ahora no se reciben pedidos (label: «hoy a las 6:00 p.m.»). */
    hours: { open: boolean; label: string } | null
}

/** Lo que manda la página al crear el pedido. Los precios NUNCA vienen de aquí: se recalculan en el servidor. */
export type WebOrderInput = {
    slug: string
    service: 'pickup' | 'delivery'
    placeId?: string
    name: string
    address?: string
    reference?: string
    lat?: number | null
    lng?: number | null
    payWith?: number | null
    items: { productId: string; quantity: number; extraIds: string[]; note?: string }[]
    /** Campo trampa: las personas lo dejan vacío. */
    website?: string
}

export type WebOrderResult =
    | { ok: true; code: string; whatsappUrl: string | null; total: number }
    | { ok: false; error: string; status: number }

export const WEB_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const WEB_CODE_RE = /\bWEB[-\s]?([A-HJ-NP-Z2-9]{6})\b/i

export const webCodeMessage = (code: string, businessName: string) =>
    `Hola, quiero confirmar mi pedido de ${businessName}: WEB-${code}`
