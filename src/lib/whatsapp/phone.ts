// Teléfonos de México. En la base se guardan 10 dígitos; al bot se le mandan con 52 adelante
// (el bot ya se encarga del "521" que WhatsApp usa para vincular: services/whatsapp-bot/src/wa-phone.js).

/** "961 123 4567", "+52 961…", "521961…" → "9611234567". null si no son 10 dígitos válidos. */
export function normalizePhone(input: string | null | undefined): string | null {
    let d = String(input ?? '').replace(/\D/g, '')
    if (d.length === 13 && d.startsWith('521')) d = d.slice(3)
    else if (d.length === 12 && d.startsWith('52')) d = d.slice(2)
    return /^\d{10}$/.test(d) ? d : null
}

/** 10 dígitos → "52" + 10 dígitos, como lo espera el bot. */
export const toWhatsApp = (phone10: string) => `52${phone10}`

/** "9611234567" → "961 123 4567" */
export function formatPhone(phone10: string | null | undefined): string {
    const d = String(phone10 ?? '')
    if (d.length !== 10) return d
    return `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`
}
