/**
 * Contacto de soporte (antes repetido en cada pantalla de estado de cuenta).
 * Mismo número que ya usaba la app; no se añadieron canales nuevos.
 */
export const SUPPORT_WHATSAPP = '529618720544'

export function supportWhatsappUrl(text: string): string {
    return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`
}
