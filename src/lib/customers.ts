// Direcciones guardadas de un cliente: lo comparten el apartado «Clientes», el punto de venta y el bot.
// Sin imports de servidor.
import { mapsLink } from '@/lib/whatsapp/chatbot/render'

/** Así se guarda la «dirección» de quien solo mandó su ubicación (ver deliveryFields del bot). */
export const LOCATION_ONLY_ADDRESS = 'Ubicación enviada por el cliente'

export type SavedAddress = {
    id?: string
    address: string
    reference: string | null
    last_used_at: string | null
    is_primary?: boolean | null
    lat?: number | string | null
    lng?: number | string | null
    map_url?: string | null
    admin_edited_at?: string | null
}

export const ADDRESS_COLUMNS = 'id, address, reference, last_used_at, is_primary, lat, lng, map_url, admin_edited_at'

/** La marcada como principal primero; después, la usada más recientemente. */
export function sortAddresses<T extends SavedAddress>(list: T[] | null | undefined): T[] {
    return (list ?? []).slice().sort((a, b) =>
        Number(!!b.is_primary) - Number(!!a.is_primary) || String(b.last_used_at ?? '').localeCompare(String(a.last_used_at ?? '')))
}

export function coordsOf(a: Pick<SavedAddress, 'lat' | 'lng'>): { lat: number; lng: number } | null {
    if (a.lat == null || a.lng == null || a.lat === '' || a.lng === '') return null
    const lat = Number(a.lat), lng = Number(a.lng)
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
}

/** La referencia escrita, sin el enlace de ubicación que se le pega a los pedidos. */
export const plainReference = (reference: string | null | undefined) =>
    String(reference ?? '').replace(/(^|\s*·\s*)(Ubicación del cliente|Mapa):\s*https:\/\/\S+/g, '').trim()

/** Enlace para abrir el mapa: el pegado por el negocio o el de las coordenadas. */
export function mapUrlOf(a: Pick<SavedAddress, 'lat' | 'lng' | 'map_url'>): string | null {
    if (a.map_url) return a.map_url
    const c = coordsOf(a)
    return c ? mapsLink(c.lat, c.lng) : null
}

/** Referencia como va en la orden y en el ticket: lo escrito y, si hay ubicación, su enlace (igual que los pedidos del bot). */
export function orderReference(a: SavedAddress): string {
    const url = mapUrlOf(a)
    return [plainReference(a.reference), url ? `Ubicación del cliente: ${url}` : ''].filter(Boolean).join(' · ')
}

/** Saca latitud y longitud de un enlace de mapas largo o de «lat, lng». Los enlaces cortos se guardan tal cual. */
export function parseMapInput(input: string): { url: string | null; lat: number | null; lng: number | null } | null {
    const text = input.trim()
    if (!text) return { url: null, lat: null, lng: null }
    const pair = '(-?\\d{1,2}\\.\\d+)\\s*,\\s*(-?\\d{1,3}\\.\\d+)'
    const bare = new RegExp(`^${pair}$`).exec(text)
    const isUrl = /^https:\/\/\S+$/.test(text)
    if (!bare && !isUrl) return null
    const m = bare || new RegExp(`!3d(-?\\d{1,2}\\.\\d+)!4d(-?\\d{1,3}\\.\\d+)`).exec(text)
        || new RegExp(`(?:[?&](?:q|query|ll|destination)=|@|/place/)${pair}`).exec(text.replace(/%2C/gi, ','))
    const lat = m ? Number(m[1]) : null
    const lng = m ? Number(m[2]) : null
    const valid = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    if (bare && !valid) return null
    return { url: bare ? null : text, lat: valid ? lat : null, lng: valid ? lng : null }
}
