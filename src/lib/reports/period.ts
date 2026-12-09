/**
 * Periodos de los reportes. Todo se calcula en hora de México (America/Mexico_City), igual que el
 * cierre de turno: el servidor y algunos navegadores están en otra zona y movían las ventas de noche
 * al día siguiente. Las fechas viajan como texto "AAAA-MM-DD".
 */

const TZ = 'America/Mexico_City'

export type PeriodKey = 'today' | 'yesterday' | '7d' | '30d' | 'this_month' | 'custom' | `m:${string}`

export type Range = { from: string; to: string }

/** Hoy en México, "2026-12-09". */
export function mxToday(now: Date = new Date()): string {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
    const get = (t: string) => (parts.find(p => p.type === t) || { value: '' }).value
    return `${get('year')}-${get('month')}-${get('day')}`
}

const toUtc = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number)
    return Date.UTC(y, m - 1, d)
}
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const addDays = (iso: string, n: number) => fromUtc(toUtc(iso) + n * 86_400_000)
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000) + 1
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`
export const monthEnd = (ym: string) => {
    const [y, m] = ym.split('-').map(Number)
    return fromUtc(Date.UTC(y, m, 0))
}

/** Meses anteriores al actual (el más reciente primero) para elegir en el selector. */
export function pastMonths(today: string, count = 12): { key: `m:${string}`; label: string }[] {
    const out: { key: `m:${string}`; label: string }[] = []
    let [y, m] = today.split('-').map(Number)
    for (let i = 0; i < count; i++) {
        m -= 1
        if (m === 0) { m = 12; y -= 1 }
        const ym = `${y}-${String(m).padStart(2, '0')}`
        out.push({ key: `m:${ym}`, label: monthLabel(ym) })
    }
    return out
}

export function monthLabel(ym: string): string {
    const label = new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    return label.charAt(0).toUpperCase() + label.slice(1)
}

export function resolveRange(key: PeriodKey, today: string, custom?: Range): Range {
    switch (key) {
        case 'today': return { from: today, to: today }
        case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y } }
        case '7d': return { from: addDays(today, -6), to: today }
        case '30d': return { from: addDays(today, -29), to: today }
        case 'this_month': return { from: monthStart(today), to: today }
        case 'custom': return custom || { from: addDays(today, -6), to: today }
        default: {
            const ym = key.slice(2)
            return { from: `${ym}-01`, to: monthEnd(ym) }
        }
    }
}

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('es-MX', { ...o, timeZone: 'UTC' })

/** "Noviembre 2026", "Hoy", "1 nov – 7 dic 2026"… para decir con claridad qué periodo se está viendo. */
export function periodLabel(key: PeriodKey, r: Range, today: string): string {
    if (key.startsWith('m:')) return monthLabel(key.slice(2))
    if (r.from === r.to) {
        const day = fmt(r.from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        const cap = day.charAt(0).toUpperCase() + day.slice(1)
        return r.from === today ? `Hoy · ${cap}` : cap
    }
    const sameYear = r.from.slice(0, 4) === r.to.slice(0, 4)
    const a = fmt(r.from, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
    const b = fmt(r.to, { day: 'numeric', month: 'short', year: 'numeric' })
    return `${a} – ${b}`
}

export const dayLabel = (iso: string, o: Intl.DateTimeFormatOptions) => fmt(iso, o)
