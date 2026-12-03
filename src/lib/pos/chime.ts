// Avisos con sonido del punto de venta (pedido nuevo por WhatsApp, pedido actualizado).
// Web Audio con soporte de Safari 12 (iPad mini 2): `webkitAudioContext`. Los navegadores solo dejan sonar después de
// que la persona toca la pantalla una vez, así que `armChime()` engancha ese primer toque.

type Ctx = AudioContext

let ctx: Ctx | null = null
let armed = false

function create(): Ctx | null {
    try {
        const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }
        const Ctor = w.AudioContext || w.webkitAudioContext
        return Ctor ? new Ctor() : null
    } catch {
        return null
    }
}

function resume() {
    if (!ctx) ctx = create()
    if (ctx && ctx.state === 'suspended') {
        try { void ctx.resume() } catch { /* sin sonido */ }
    }
}

/** Activa el sonido con el primer toque o tecla. Seguro de llamar varias veces. */
export function armChime() {
    if (armed || typeof window === 'undefined') return
    armed = true
    const unlock = () => {
        resume()
        window.removeEventListener('pointerdown', unlock)
        window.removeEventListener('touchstart', unlock)
        window.removeEventListener('keydown', unlock)
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('touchstart', unlock)
    window.addEventListener('keydown', unlock)
}

/** ¿Ya se puede hacer sonido? (si no, la persona aún no ha tocado la pantalla) */
export function chimeReady(): boolean {
    return !!ctx && ctx.state === 'running'
}

function tone(c: Ctx, freq: number, start: number, dur: number, volume: number) {
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, start)
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)
    osc.connect(gain)
    gain.connect(c.destination)
    osc.start(start)
    osc.stop(start + dur + 0.05)
}

/** 'order' = pedido nuevo (ding-dong doble, se nota) · 'update' = pedido actualizado (un toque suave). */
export function playChime(kind: 'order' | 'update') {
    if (typeof window === 'undefined') return
    resume()
    if (!ctx || ctx.state !== 'running') return
    const t = ctx.currentTime + 0.02
    if (kind === 'order') {
        tone(ctx, 880, t, 0.28, 0.35)
        tone(ctx, 1175, t + 0.22, 0.4, 0.35)
        tone(ctx, 880, t + 0.8, 0.28, 0.35)
        tone(ctx, 1175, t + 1.02, 0.4, 0.35)
    } else {
        tone(ctx, 660, t, 0.35, 0.25)
    }
}
