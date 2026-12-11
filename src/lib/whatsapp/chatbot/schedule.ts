// Horario de atención del bot de WhatsApp. Sin imports del servidor: se usa también en la pantalla de ajustes.
//
// El bot NO decide solo si hay servicio: lo dice este horario (hora de México). Fuera de horario el servidor
// contesta con un mensaje fijo, sin llamar a la IA y sin tomar pedidos nuevos.

export type BotSchedule = {
    enabled: boolean
    /** Hora a la que abre, "HH:MM" (24 h). */
    open: string
    /** Hora a la que cierra, "HH:MM". Si es menor o igual a la de apertura, cierra al día siguiente (ej. 18:00 → 02:00). */
    close: string
    /** Días que se atiende: 0 = domingo … 6 = sábado. */
    days: number[]
}

export const DEFAULT_SCHEDULE: BotSchedule = { enabled: false, open: '18:00', close: '22:30', days: [0, 1, 2, 3, 4, 5, 6] }

export const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
/** Etiquetas cortas para los botones (L M X J V S D, empezando en lunes). */
export const DAY_CHIPS: { day: number; label: string; name: string }[] = [
    { day: 1, label: 'L', name: 'lunes' }, { day: 2, label: 'M', name: 'martes' }, { day: 3, label: 'X', name: 'miércoles' },
    { day: 4, label: 'J', name: 'jueves' }, { day: 5, label: 'V', name: 'viernes' }, { day: 6, label: 'S', name: 'sábado' }, { day: 0, label: 'D', name: 'domingo' },
]

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }

/** Lee el horario de la base con cuidado: lo que no tenga forma válida se ignora (= sin horario). */
export function parseSchedule(v: unknown): BotSchedule {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...DEFAULT_SCHEDULE }
    const r = v as Record<string, unknown>
    const open = typeof r.open === 'string' && TIME_RE.test(r.open) ? r.open : DEFAULT_SCHEDULE.open
    const close = typeof r.close === 'string' && TIME_RE.test(r.close) ? r.close : DEFAULT_SCHEDULE.close
    const days = Array.isArray(r.days)
        ? Array.from(new Set(r.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))).sort()
        : DEFAULT_SCHEDULE.days
    return { enabled: r.enabled === true && days.length > 0, open, close, days }
}

/** "18:00" → "6:00 p.m.", "22:30" → "10:30 p.m.", "00:00" → "12:00 a.m." */
export function timeLabel(hhmm: string): string {
    const [h, m] = hhmm.split(':').map(Number)
    const suffix = h >= 12 ? 'p.m.' : 'a.m.'
    const h12 = h % 12 === 0 ? 12 : h % 12
    return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

/** Fecha y hora actuales en México (el negocio y sus clientes están en esa zona). */
export function mxClock(now: Date): { dow: number; minutes: number } {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Mexico_City', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now)
    const get = (t: string) => parts.find(p => p.type === t)?.value || ''
    const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'))
    return { dow: dow < 0 ? 0 : dow, minutes: (Number(get('hour')) % 24) * 60 + Number(get('minute')) }
}

/** Día de hoy en México (YYYY-MM-DD). */
export const mxDate = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City' }).format(now)

export type ScheduleStatus =
    | { kind: 'always' }
    | { kind: 'open'; closesAt: string; untilLabel: string }
    | { kind: 'closed'; opensAt: string; whenLabel: string; closesAt: string }
    | { kind: 'never' }

/**
 * ¿Está abierto ahora? Si no, cuándo abre. `whenLabel` es lo que se le dice al cliente:
 * "hoy a las 6:00 p.m.", "mañana a las 6:00 p.m." o "el jueves a las 6:00 p.m.".
 */
export function scheduleStatus(s: BotSchedule, now: Date = new Date()): ScheduleStatus {
    if (!s.enabled) return { kind: 'always' }
    if (s.days.length === 0) return { kind: 'never' }
    const { dow, minutes } = mxClock(now)
    const openMin = toMin(s.open)
    const closeMin = toMin(s.close)
    const span = closeMin > openMin ? closeMin - openMin : 1440 - openMin + closeMin // cierra al día siguiente
    let next: { start: number; k: number } | null = null
    // Ventanas que empiezan ayer (por si cierran pasada la medianoche), hoy y los próximos 7 días.
    for (let k = -1; k <= 7; k++) {
        if (!s.days.includes(((dow + k) % 7 + 7) % 7)) continue
        const start = k * 1440 + openMin
        const end = start + span
        if (start <= minutes && minutes < end) return { kind: 'open', closesAt: s.close, untilLabel: timeLabel(s.close) }
        if (start > minutes && (!next || start < next.start)) next = { start, k }
    }
    if (!next) return { kind: 'never' }
    const dayName = DAY_NAMES[(dow + next.k) % 7]
    const when = next.k <= 0 ? 'hoy' : next.k === 1 ? 'mañana' : `el ${dayName}`
    return { kind: 'closed', opensAt: s.open, whenLabel: `${when} a las ${timeLabel(s.open)}`, closesAt: s.close }
}

/** Resumen legible del horario para el bot y la pantalla de ajustes: "todos los días de 6:00 p.m. a 10:30 p.m.". */
export function scheduleSummary(s: BotSchedule): string {
    const all = s.days.length === 7
    const days = all ? 'todos los días' : DAY_CHIPS.filter(d => s.days.includes(d.day)).map(d => d.name).join(', ')
    return `${days} de ${timeLabel(s.open)} a ${timeLabel(s.close)}`
}
