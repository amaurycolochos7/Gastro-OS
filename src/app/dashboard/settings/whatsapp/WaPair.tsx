'use client'

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import s from './whatsapp.module.css'
import { Button } from '@/components/ui/Button'
import { FormField, Input } from '@/components/ui/Field'
import { Icon } from '@/components/ui/Icon'

/**
 * Conectar un WhatsApp SOLO con código (no se usa QR) — copia del flujo de Forbice:
 * se escribe el número, WhatsApp da un código de 8 letras y se teclea en ese mismo celular
 * (Dispositivos vinculados → Vincular un dispositivo → «Vincular con el número de teléfono»).
 * Funciona aunque el panel esté abierto en ese mismo celular. El estado (y el código) lo trae
 * el sondeo de la pantalla; aquí se pide y se guía paso a paso.
 */
export type WaLinkStatus = {
    isConnected: boolean
    initializing: boolean
    hasQr?: boolean
    pairing?: 'ready' | 'waiting' | null
    lastError?: string | null
}

/** «ABCDEFGH» → «ABCD-EFGH», como lo muestra WhatsApp. */
const pretty = (code: string) => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code)
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

const Spinner = () => <span className={s.spinner} aria-hidden />

export function WaCodeLink({
    st, code, codePhone, pairMsg, defaultPhone = '', request, footer,
}: {
    st: WaLinkStatus | undefined
    code: string | null | undefined
    codePhone: string | null | undefined
    pairMsg: string | null | undefined
    defaultPhone?: string
    request: (phone: string) => Promise<{ ok: boolean; error?: string }>
    footer?: ReactNode
}) {
    const [phone, setPhone] = useState(defaultPhone)
    const [err, setErr] = useState<string | null>(null)
    const [askedAt, setAskedAt] = useState<number | null>(null)
    const [editing, setEditing] = useState(false)
    const [copied, setCopied] = useState(false)
    const [busy, start] = useTransition()
    const digits = phone.replace(/\D/g, '')

    const ask = () =>
        start(async () => {
            setErr(null)
            const r = await request(phone)
            if (!r.ok) { setErr(r.error ?? 'No se pudo pedir el código.'); return }
            setAskedAt(Date.now())
            setEditing(false)
        })

    const ready = !!code && st?.pairing === 'ready' && !editing
    // eslint-disable-next-line react-hooks/purity -- el sondeo de la pantalla vuelve a pintar cada pocos segundos
    const recentlyAsked = askedAt != null && Date.now() - askedAt < 25_000
    const waiting = !ready && !editing && !pairMsg && (st?.pairing === 'waiting' || recentlyAsked)
    const reconnecting = !ready && !waiting && !!st?.initializing && !st?.hasQr && askedAt == null

    if (ready) {
        return (
            <div>
                <p className={s.headline}>Escribe este código en WhatsApp</p>
                <div className={s.codeBox}>
                    <p className={s.code} aria-label={`Código ${code!.split('').join(' ')}`}>{pretty(code!)}</p>
                    <button
                        type="button"
                        className={s.linkBtn}
                        onClick={() => navigator.clipboard?.writeText(code!).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => undefined)}
                    >
                        {copied ? '¡Copiado!' : 'Copiar'}
                    </button>
                    <p className={s.codeFor}>
                        Para el número terminado en <b>{codePhone ?? '····'}</b> ·{' '}
                        <button type="button" className={s.linkBtn} onClick={() => setEditing(true)}>usar otro número</button>
                    </p>
                </div>
                <div className={s.hint}>
                    <Icon name="bell" size={18} />
                    <p>
                        A veces WhatsApp manda a ese celular una notificación para vincular: si te llega, tócala y escribe el código.{' '}
                        <b>Casi siempre no llega, y es normal:</b> sigue estos pasos.
                    </p>
                </div>
                <PhoneGuide code={code!} />
                <p className={s.small}>WhatsApp cambia el código cada pocos minutos; aquí siempre ves el vigente. Si pasan unos 10 minutos sin vincular, pide uno nuevo.</p>
                {footer}
            </div>
        )
    }

    if (waiting || reconnecting) {
        return (
            <div>
                <div className={s.waiting} role="status">
                    <Spinner />
                    <div>
                        <p className={s.headline}>{reconnecting ? 'Conectando tu WhatsApp…' : 'Preparando tu código…'}</p>
                        <p className={s.muted}>
                            {reconnecting ? 'Tarda menos de un minuto.' : 'WhatsApp tarda hasta un minuto en darlo. Mientras, mira cómo se hace en el celular.'}
                        </p>
                    </div>
                </div>
                {!reconnecting && <PhoneGuide code={null} />}
                {footer}
            </div>
        )
    }

    return (
        <div>
            <p className={s.headline}>Conecta el WhatsApp de tu negocio</p>
            <p className={s.muted}>
                Sin escanear nada: escribe el número, te damos un <b>código de 8 letras</b> y lo escribes en WhatsApp, en ese mismo celular. Toma menos de un minuto.
            </p>
            {st?.lastError && !pairMsg && <p className={s.error}>{st.lastError}</p>}
            <div style={{ maxWidth: 360, marginTop: 'var(--space-4)' }}>
                <FormField label="Número del WhatsApp de tu negocio" htmlFor="wa-pair-phone">
                    <Input
                        id="wa-pair-phone"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        leadingIcon="phone"
                        value={phone}
                        onChange={e => setPhone(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && digits.length >= 10 && !busy && ask()}
                        placeholder="961 123 4567"
                    />
                </FormField>
            </div>
            {(err || pairMsg) && <div className={s.notice}>{err ?? pairMsg}</div>}
            <div className={s.row}>
                <Button variant="primary" loading={busy} disabled={digits.length < 10} onClick={ask}>
                    Pedir mi código
                </Button>
                {editing && (
                    <Button variant="secondary" onClick={() => setEditing(false)}>Volver al código</Button>
                )}
            </div>
            <p className={s.overline}>Así se hace en el celular</p>
            <PhoneGuide code={null} />
            {footer}
        </div>
    )
}

// ── Simulación paso a paso de lo que se ve en el celular ─────────────────────────

type Screen = 'home' | 'menu' | 'devices' | 'camera' | 'code'
const STEPS: { screen: Screen; title: string; text: string }[] = [
    { screen: 'home', title: 'Abre WhatsApp', text: 'En el celular del número que vas a conectar. Android: toca los tres puntos ⋮ arriba a la derecha. iPhone: toca «Configuración» abajo.' },
    { screen: 'menu', title: 'Dispositivos vinculados', text: 'Entra a «Dispositivos vinculados».' },
    { screen: 'devices', title: 'Vincular un dispositivo', text: 'Toca el botón «Vincular un dispositivo». Puede pedirte tu huella o tu PIN.' },
    { screen: 'camera', title: 'Con el número de teléfono', text: 'Se abre la cámara: no escanees nada. Abajo toca «Vincular con el número de teléfono».' },
    { screen: 'code', title: 'Escribe el código', text: 'Escribe el código de 8 letras de esta pantalla. En segundos aquí dirá «Conectado».' },
]

/** Recuadro que «toca» el elemento de cada paso. */
const Tap = ({ round = true }: { round?: boolean }) => <span aria-hidden className={cx(s.tap, !round && s.tapSquare)} />
const Bar = ({ w }: { w: string }) => <span className={s.bar} style={{ width: w }} />

function PhoneScreen({ screen, code }: { screen: Screen; code: string | null }) {
    if (screen === 'home' || screen === 'menu') {
        return (
            <div className={s.scr}>
                <div className={s.scrTop}>
                    <span className={s.waBrand}>WhatsApp</span>
                    <span className={s.rel}>⋮{screen === 'home' && <Tap />}</span>
                </div>
                <div className={s.chats}>
                    {[0, 1, 2, 3, 4].map(i => (
                        <div key={i} className={s.chatRow}>
                            <span className={s.avatar} />
                            <span className={s.chatLines}><Bar w="50%" /><Bar w="80%" /></span>
                        </div>
                    ))}
                </div>
                <div className={s.tabbar}>
                    <span>Chats</span>
                    <span>Llamadas</span>
                    <span className={s.rel}>⚙ Configuración{screen === 'home' && <Tap round={false} />}</span>
                </div>
                {screen === 'menu' && (
                    <div className={s.menu}>
                        {['Nuevo grupo', 'Mensajes destacados', 'Dispositivos vinculados', 'Ajustes'].map(t => (
                            <p key={t} className={cx(s.rel, s.menuItem, t === 'Dispositivos vinculados' && s.strong)}>
                                {t}
                                {t === 'Dispositivos vinculados' && <Tap round={false} />}
                            </p>
                        ))}
                    </div>
                )}
            </div>
        )
    }
    if (screen === 'devices') {
        return (
            <div className={cx(s.scr, s.pad)}>
                <p className={s.scrTitle}>Dispositivos vinculados</p>
                <div className={s.center}>
                    <span className={s.laptop}>💻</span>
                    <p className={s.tiny}>Usa WhatsApp en otros dispositivos</p>
                    <span className={cx(s.rel, s.greenPill)}>Vincular un dispositivo<Tap /></span>
                </div>
                <div className={s.chatLines} style={{ marginTop: 24 }}><Bar w="66%" /><Bar w="50%" /></div>
            </div>
        )
    }
    if (screen === 'camera') {
        return (
            <div className={cx(s.scr, s.camera)}>
                <p className={s.scrTitle} style={{ color: '#fff' }}>Vincular un dispositivo</p>
                <div className={s.viewfinder} />
                <p className={s.tiny} style={{ color: 'rgba(255,255,255,.6)', textAlign: 'center' }}>No escanees nada</p>
                <span className={cx(s.rel, s.cameraLink)}>Vincular con el número de teléfono<Tap /></span>
            </div>
        )
    }
    const chars = (code ?? '').padEnd(8, ' ').slice(0, 8).split('')
    return (
        <div className={cx(s.scr, s.pad, s.center)}>
            <p className={s.scrTitle}>Ingresa el código</p>
            <p className={s.tiny}>El que aparece en GastroOS</p>
            <div className={cx(s.rel, s.codeCells)}>
                {chars.map((c, i) => (
                    <span key={i} className={s.cell} style={i === 4 ? { marginLeft: 6 } : undefined}>{c.trim() || '•'}</span>
                ))}
                <Tap round={false} />
            </div>
            <p className={s.linking}>Vinculando…</p>
        </div>
    )
}

/** Simulación: el celular con la pantalla del paso y la lista de pasos. Avanza sola hasta que la tocan. */
export function PhoneGuide({ code }: { code: string | null }) {
    const [i, setI] = useState(0)
    const [auto, setAuto] = useState(true)
    const reduce = useRef(false)
    useEffect(() => {
        reduce.current = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    }, [])
    useEffect(() => {
        if (!auto || reduce.current) return
        const t = setTimeout(() => setI(n => (n + 1) % STEPS.length), 4000)
        return () => clearTimeout(t)
    }, [i, auto])
    const go = (n: number) => {
        setAuto(false)
        setI((n + STEPS.length) % STEPS.length)
    }
    const cur = STEPS[i]
    return (
        <div className={s.guide}>
            <div>
                <div className={s.phone} aria-hidden>
                    <span className={s.notch} />
                    <div className={s.phoneInner}><PhoneScreen screen={cur.screen} code={code} /></div>
                </div>
                <div className={s.guideNav}>
                    <button type="button" className={s.navBtn} onClick={() => go(i - 1)} aria-label="Paso anterior">‹</button>
                    <span className={s.muted}>{i + 1} de {STEPS.length}</span>
                    <button type="button" className={s.navBtn} onClick={() => go(i + 1)} aria-label="Paso siguiente">›</button>
                </div>
            </div>
            <ol className={s.steps}>
                {STEPS.map((st, n) => (
                    <li key={st.title}>
                        <button type="button" onClick={() => go(n)} className={cx(s.step, n === i && s.stepOn)} aria-current={n === i ? 'step' : undefined}>
                            <span className={cx(s.stepNum, n === i && s.stepNumOn)}>{n + 1}</span>
                            <span>
                                <span className={s.stepTitle}>{st.title}</span>
                                {n === i && <span className={s.stepText}>{st.text}</span>}
                            </span>
                        </button>
                    </li>
                ))}
            </ol>
        </div>
    )
}
