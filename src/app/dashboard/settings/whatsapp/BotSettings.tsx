'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useDialog } from '@/lib/context/DialogContext'
import { Section } from '@/components/ui/Page'
import { Button } from '@/components/ui/Button'
import { Card, MultiChips } from '@/components/ui/Data'
import { FormField, Input, Switch, Textarea } from '@/components/ui/Field'
import { Badge, InlineAlert, LoadingState } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { DAY_CHIPS, scheduleStatus, scheduleSummary, type BotSchedule } from '@/lib/whatsapp/chatbot/schedule'
import { DEFAULT_ETA, type BotSettings as BotValues, type ChatState, type HistoryMsg, type PickupPoint } from '@/lib/whatsapp/chatbot/types'

type SavePatch = {
    bot_delivery?: boolean
    bot_pickup?: boolean
    bot_ask_change?: boolean
    bot_upsell?: boolean
    bot_notes?: string | null
    bot_off_product_ids?: string[]
    bot_off_category_ids?: string[]
    bot_ingredients?: string | null
    bot_ingredient_category_ids?: string[]
    bot_pickup_points?: PickupPoint[]
    bot_eta?: string | null
    bot_schedule?: BotSchedule | null
}

type CatRow = { id: string; name: string; position: number | null }
type ProdRow = { id: string; name: string; price: number; category_id: string | null; active: boolean | null }

type Line = { from: 'me' | 'bot' | 'note'; text: string }

const FEATURES = [
    'Contesta solo cuando un cliente te escribe. Nunca manda mensajes por su cuenta.',
    'Responde con pausas de 5 a 8 segundos y el aviso de «escribiendo…», como una persona.',
    'Los precios y totales los pone el sistema con tu menú de hoy. La inteligencia artificial no los inventa.',
    'Solo habla de tu menú y de pedidos. Preguntas técnicas o de otros temas no se contestan.',
    'Si alguien pide hablar con una persona, el bot se calla 2 horas en ese chat.',
    'Cuando el cliente confirma su resumen, el pedido llega a tu punto de venta con aviso y sonido. Tú o tu cajero lo aceptan y entra a la cola.',
    'Si el cliente agrega algo después, el bot le manda el resumen otra vez y, al confirmar, la orden se actualiza sola y se marca de otro color.',
]

/** Vista previa como la pinta WhatsApp: *negritas* y _cursivas_. */
function waFormat(text: string) {
    return text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((part, i) =>
        /^\*[^*]+\*$/.test(part) ? <strong key={i}>{part.slice(1, -1)}</strong>
            : /^_[^_]+_$/.test(part) ? <em key={i}>{part.slice(1, -1)}</em>
                : part)
}

const NOTE_REASON: Record<string, string> = {
    'filtro:link': 'El bot no contestaría esto (mensaje con enlace).',
    'filtro:technical': 'El bot no contestaría esto (pregunta técnica).',
    'filtro:manipulation': 'El bot no contestaría esto (intento de cambiar sus reglas).',
    'filtro:too_long': 'El bot no contestaría esto (mensaje demasiado largo).',
    'filtro:empty': 'Escribe un mensaje.',
    abuse: 'El bot no contestaría esto (fuera de lo permitido).',
    off_topic_silencio: 'El bot ya no contesta temas ajenos al negocio.',
    off_topic_pausa: 'El bot dejaría de contestar a este cliente por un rato.',
}

export function BotSettings({ bot, connected, saveSettings, onToggled }: {
    bot: BotValues
    connected: boolean
    saveSettings: (patch: SavePatch) => Promise<boolean>
    /** Se llama después de encender o apagar, para recargar los ajustes. */
    onToggled: () => void
}) {
    const supabase = useMemo(() => createClient(), [])
    const { alert } = useDialog()
    const [ai, setAi] = useState<boolean | null>(null)
    const [toggling, setToggling] = useState(false)
    // null = sin tocar: se muestra lo guardado; así no hace falta copiar el valor en un efecto.
    const [draft, setDraft] = useState<string | null>(null)
    const notes = draft ?? bot.notes
    const [savingNotes, setSavingNotes] = useState(false)
    const [cats, setCats] = useState<CatRow[] | null>(null)
    const [prods, setProds] = useState<ProdRow[]>([])

    useEffect(() => {
        let alive = true
        fetch('/api/whatsapp/bot', { cache: 'no-store' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (alive) setAi(d ? !!d.ai : null) })
            .catch(() => undefined)
        return () => { alive = false }
    }, [])

    const loadMenu = useCallback(async () => {
        const [c, p] = await Promise.all([
            supabase.from('categories').select('id, name, position').order('position'),
            supabase.from('products').select('id, name, price, category_id, active').is('deleted_at', null).order('name'),
        ])
        setCats((c.data as CatRow[]) || [])
        setProds(((p.data as ProdRow[]) || []).filter(x => x.active !== false))
    }, [supabase])

    useEffect(() => {
        if (!bot.enabled) return
        const t = setTimeout(loadMenu, 0)
        return () => clearTimeout(t)
    }, [bot.enabled, loadMenu])

    const toggle = async (enabled: boolean) => {
        setToggling(true)
        const r = await fetch('/api/whatsapp/bot', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
        }).then(x => x.json()).catch(() => ({ ok: false, error: 'No hay conexión. Revisa tu internet.' }))
        setToggling(false)
        if (!r.ok) { await alert({ title: 'No se pudo cambiar', message: r.error || 'Intenta de nuevo.', variant: 'warning' }); return }
        onToggled()
    }

    // ── Menú de hoy ──
    const off = useMemo(() => new Set(bot.offProductIds), [bot.offProductIds])
    const offCats = useMemo(() => new Set(bot.offCategoryIds), [bot.offCategoryIds])
    const groups = useMemo(() => {
        const list = (cats || []).map(c => ({ id: c.id as string | null, name: c.name, items: prods.filter(p => p.category_id === c.id) }))
        const loose = prods.filter(p => !p.category_id || !(cats || []).some(c => c.id === p.category_id))
        if (loose.length) list.push({ id: null, name: 'Otros', items: loose })
        return list.filter(g => g.items.length > 0)
    }, [cats, prods])

    const toggleProduct = (id: string, on: boolean) =>
        saveSettings({ bot_off_product_ids: on ? bot.offProductIds.filter(x => x !== id) : [...bot.offProductIds, id] })
    const toggleCategory = (id: string, on: boolean) =>
        saveSettings({ bot_off_category_ids: on ? bot.offCategoryIds.filter(x => x !== id) : [...bot.offCategoryIds, id] })
    const allOn = () => saveSettings({ bot_off_product_ids: [], bot_off_category_ids: [] })
    const onlyThis = (id: string) =>
        saveSettings({ bot_off_product_ids: [], bot_off_category_ids: groups.filter(g => g.id && g.id !== id).map(g => g.id as string) })
    const offCount = prods.filter(p => off.has(p.id) || (p.category_id ? offCats.has(p.category_id) : false)).length

    // Ingredientes (para productos como hamburguesas que llevan «todo»)
    const [ingDraft, setIngDraft] = useState<string | null>(null)
    const ingredients = ingDraft ?? bot.ingredients
    const [savingIng, setSavingIng] = useState(false)
    const saveIngredients = async () => {
        setSavingIng(true)
        const ok = await saveSettings({ bot_ingredients: ingredients.trim() || null })
        setSavingIng(false)
        if (ok) setIngDraft(null)
    }
    const ingCats = useMemo(() => new Set(bot.ingredientCategoryIds), [bot.ingredientCategoryIds])
    const toggleIngCategory = (id: string, on: boolean) =>
        saveSettings({ bot_ingredient_category_ids: on ? [...bot.ingredientCategoryIds, id] : bot.ingredientCategoryIds.filter(x => x !== id) })

    // Puntos para recoger (p. ej. dos combis) y tiempo estimado
    const [pointForm, setPointForm] = useState<{ id: string | null; name: string; description: string } | null>(null)
    const [savingPoint, setSavingPoint] = useState(false)
    const points = bot.pickupPoints
    const savePoints = (next: PickupPoint[]) => saveSettings({ bot_pickup_points: next })
    const submitPoint = async () => {
        if (!pointForm) return
        const name = pointForm.name.trim().slice(0, 40)
        if (!name) return
        const description = pointForm.description.trim().slice(0, 160)
        setSavingPoint(true)
        const next = pointForm.id
            ? points.map(p => (p.id === pointForm.id ? { ...p, name, description } : p))
            : [...points, { id: `${name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'punto'}-${Date.now().toString(36).slice(-4)}`, name, description, open: true }]
        const ok = await savePoints(next)
        setSavingPoint(false)
        if (ok) setPointForm(null)
    }
    const removePoint = (id: string) => savePoints(points.filter(p => p.id !== id))
    const [etaDraft, setEtaDraft] = useState<string | null>(null)
    const eta = etaDraft ?? bot.eta
    const [savingEta, setSavingEta] = useState(false)
    const saveEta = async () => {
        setSavingEta(true)
        const v = eta.trim()
        const ok = await saveSettings({ bot_eta: !v || v === DEFAULT_ETA ? null : v.slice(0, 60) })
        setSavingEta(false)
        if (ok) setEtaDraft(null)
    }

    // Horario de atención (hora de México): fuera de él el bot avisa que no hay servicio y a qué hora abre
    const [schedDraft, setSchedDraft] = useState<BotSchedule | null>(null)
    const sched = schedDraft ?? bot.schedule
    const [savingSched, setSavingSched] = useState(false)
    const schedChanged = schedDraft !== null && JSON.stringify(schedDraft) !== JSON.stringify(bot.schedule)
    const saveSchedule = async () => {
        if (!schedDraft) return
        setSavingSched(true)
        const ok = await saveSettings({ bot_schedule: schedDraft })
        setSavingSched(false)
        if (ok) setSchedDraft(null)
    }
    const schedNow = scheduleStatus(sched)

    const saveNotes = async () => {
        setSavingNotes(true)
        const ok = await saveSettings({ bot_notes: notes.trim() || null })
        setSavingNotes(false)
        if (ok) setDraft(null)
    }

    // ── Probador ──
    const [lines, setLines] = useState<Line[]>([])
    const [msg, setMsg] = useState('')
    const [busy, setBusy] = useState(false)
    const [chatState, setChatState] = useState<ChatState | null>(null)
    const [history, setHistory] = useState<HistoryMsg[]>([])
    const chatRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        const el = chatRef.current
        if (el) el.scrollTop = el.scrollHeight
    }, [lines, busy])

    const send = async (shareLocation: boolean) => {
        const text = msg.trim()
        if (busy || (!shareLocation && !text)) return
        setBusy(true)
        setLines(l => [...l, { from: 'me', text: shareLocation ? 'Ubicación enviada' : text }])
        setMsg('')
        try {
            const res = await fetch('/api/whatsapp/bot/test', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: text, shareLocation, state: chatState, history }),
            })
            const d = await res.json().catch(() => ({}))
            if (!res.ok) {
                setLines(l => [...l, { from: 'note', text: d.error || 'No se pudo probar. Intenta de nuevo.' }])
            } else {
                setChatState(d.state as ChatState)
                setHistory(d.history as HistoryMsg[])
                const parts = (d.parts as string[]) || []
                if (parts.length === 0) setLines(l => [...l, { from: 'note', text: NOTE_REASON[d.reason as string] || 'El bot no contestaría esto.' }])
                else setLines(l => [...l, ...parts.map(p => ({ from: 'bot' as const, text: p })),
                    ...(d.submit ? [{ from: 'note' as const, text: d.submit === 'create' ? 'En el chat real, aquí el pedido llegaría a tu punto de venta con aviso y sonido.' : 'En el chat real, aquí se actualizaría la orden que está en cola.' }] : [])])
            }
        } catch {
            setLines(l => [...l, { from: 'note', text: 'No hay conexión. Revisa tu internet.' }])
        }
        setBusy(false)
    }
    const resetChat = () => { setLines([]); setChatState(null); setHistory([]); setMsg('') }

    return (
        <Section
            title="Bot conversacional"
            description="Atiende a tus clientes por WhatsApp: saluda, enseña el menú del día y junta el pedido. Tú lo capturas en el punto de venta."
            id="bot"
        >
            <Card>
                <div className="bot-stack">
                    <div className="ui-settings__row">
                        <span className="ui-setting__text">
                            <label className="ui-setting__title" htmlFor="bot-enabled">Activar bot conversacional</label>
                            <span className="ui-setting__desc">
                                {bot.enabled ? 'Está contestando a quien escribe a tu WhatsApp.' : 'Apagado: no contesta a nadie.'}
                            </span>
                        </span>
                        <Switch id="bot-enabled" label="Activar bot conversacional" checked={bot.enabled} disabled={toggling || (ai === false && !bot.enabled)}
                            onChange={toggle} />
                    </div>
                    {ai === false && (
                        <InlineAlert tone="warning" title="Falta la inteligencia artificial en el servidor">
                            El servicio todavía no tiene la llave de OpenAI configurada. Contacta a soporte.
                        </InlineAlert>
                    )}
                    {!connected && (
                        <InlineAlert tone="warning" title="Tu WhatsApp no está conectado">
                            El bot solo contesta cuando WhatsApp está conectado. Conéctalo arriba, en Conexión.
                        </InlineAlert>
                    )}
                    {!bot.enabled && (
                        <ul className="bot-features">
                            {FEATURES.map(f => (
                                <li key={f}><Icon name="checkCircle" size={18} /><span>{f}</span></li>
                            ))}
                        </ul>
                    )}
                </div>
            </Card>

            {bot.enabled && (
                <>
                    <Card>
                        <div className="bot-stack">
                            <h3 className="bot-heading">Cómo se comporta</h3>
                            <ul className="bot-features">
                                {FEATURES.map(f => (
                                    <li key={f}><Icon name="checkCircle" size={18} /><span>{f}</span></li>
                                ))}
                            </ul>
                        </div>
                    </Card>

                    <div className="ui-settings">
                        <div className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor="bot-delivery">Pedidos a domicilio</label>
                                <span className="ui-setting__desc">Pide la dirección o la ubicación del cliente.</span>
                            </span>
                            <Switch id="bot-delivery" label="Pedidos a domicilio" checked={bot.delivery} onChange={v => saveSettings({ bot_delivery: v })} />
                        </div>
                        <div className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor="bot-pickup">Pedidos para recoger</label>
                                <span className="ui-setting__desc">El cliente pasa por su pedido al local.</span>
                            </span>
                            <Switch id="bot-pickup" label="Pedidos para recoger" checked={bot.pickup} onChange={v => saveSettings({ bot_pickup: v })} />
                        </div>
                        <div className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor="bot-change">Preguntar con cuánto paga</label>
                                <span className="ui-setting__desc">Para que el repartidor lleve cambio.</span>
                            </span>
                            <Switch id="bot-change" label="Preguntar con cuánto paga" checked={bot.askChange} onChange={v => saveSettings({ bot_ask_change: v })} />
                        </div>
                        <div className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor="bot-upsell">Sugerir algo más</label>
                                <span className="ui-setting__desc">Antes de cerrar pregunta si desea agregar algo y le dice qué más tienes.</span>
                            </span>
                            <Switch id="bot-upsell" label="Sugerir algo más" checked={bot.upsell} onChange={v => saveSettings({ bot_upsell: v })} />
                        </div>
                    </div>
                    {!bot.delivery && !bot.pickup && (
                        <InlineAlert tone="warning" title="Apagaste las dos formas de entrega">
                            El bot no podrá cerrar pedidos. Activa al menos una.
                        </InlineAlert>
                    )}

                    <Card>
                        <div className="bot-stack">
                            <FormField
                                label="Indicaciones para el bot"
                                htmlFor="bot-notes"
                                hint="Lo que quieres que sepa: horario, costo de envío, zonas, promociones. Si no lo escribes aquí, el bot dice que el equipo lo confirma."
                            >
                                <Textarea id="bot-notes" rows={3} maxLength={600} value={notes} placeholder="Ej. Abrimos de 6 pm a 11 pm. Envío $20 en la colonia centro."
                                    onChange={e => setDraft(e.target.value)} />
                            </FormField>
                            {notes.trim() !== bot.notes.trim() && (
                                <div className="bot-tools">
                                    <Button variant="primary" onClick={saveNotes} loading={savingNotes}>Guardar indicaciones</Button>
                                    <Button variant="secondary" onClick={() => setDraft(null)} disabled={savingNotes}>Descartar</Button>
                                </div>
                            )}
                        </div>
                    </Card>

                    <Card>
                        <div className="bot-stack">
                            <div>
                                <h3 className="bot-heading">Horario de atención</h3>
                                <p className="bot-note">
                                    Fuera de este horario el bot avisa que por el momento no hay servicio y a qué hora abren, y no toma pedidos nuevos
                                    (no gasta inteligencia artificial). Quien ya tiene un pedido en cola sigue pudiendo agregarle cosas. Hora de México.
                                </p>
                            </div>
                            <div className="ui-settings__row">
                                <span className="ui-setting__text">
                                    <label className="ui-setting__title" htmlFor="bot-sched">Atender solo en este horario</label>
                                    <span className="ui-setting__desc">{sched.enabled ? 'Fuera de horario avisa a qué hora abren.' : 'Apagado: contesta a cualquier hora.'}</span>
                                </span>
                                <Switch id="bot-sched" label="Atender solo en este horario" checked={sched.enabled}
                                    onChange={v => setSchedDraft({ ...sched, enabled: v })} />
                            </div>
                            {sched.enabled && (
                                <>
                                    <div className="ui-form-row">
                                        <FormField label="Abre" htmlFor="bot-open">
                                            <Input id="bot-open" type="time" value={sched.open} onChange={e => e.target.value && setSchedDraft({ ...sched, open: e.target.value })} />
                                        </FormField>
                                        <FormField label="Cierra" htmlFor="bot-close" hint="Si cierras después de medianoche, pon la hora de la madrugada (ej. 2:00 a.m.).">
                                            <Input id="bot-close" type="time" value={sched.close} onChange={e => e.target.value && setSchedDraft({ ...sched, close: e.target.value })} />
                                        </FormField>
                                    </div>
                                    <FormField label="Días que atiendes">
                                        <MultiChips label="Días que atiendes" value={sched.days}
                                            onChange={days => setSchedDraft({ ...sched, days: days.slice().sort() })}
                                            options={DAY_CHIPS.map(d => ({ value: d.day, label: d.label, title: d.name }))} />
                                    </FormField>
                                    {sched.days.length === 0 ? (
                                        <InlineAlert tone="warning" title="Elige al menos un día">Sin días el bot dirá que no está tomando pedidos.</InlineAlert>
                                    ) : (
                                        <p className="bot-note">
                                            {scheduleSummary(sched).replace(/\.$/, '')}. Ahora mismo:{' '}
                                            <strong>{schedNow.kind === 'open' ? `abierto (hasta las ${schedNow.untilLabel})` : schedNow.kind === 'closed' ? `cerrado (abre ${schedNow.whenLabel})` : 'sin servicio'}</strong>.
                                        </p>
                                    )}
                                </>
                            )}
                            {schedChanged && (
                                <div className="bot-tools">
                                    <Button variant="primary" onClick={saveSchedule} loading={savingSched} disabled={sched.enabled && sched.days.length === 0}>Guardar horario</Button>
                                    <Button variant="secondary" onClick={() => setSchedDraft(null)} disabled={savingSched}>Descartar</Button>
                                </div>
                            )}
                        </div>
                    </Card>

                    <Card>
                        <div className="bot-stack">
                            <div>
                                <h3 className="bot-heading">Puntos para recoger</h3>
                                <p className="bot-note">
                                    Si tienes más de un lugar (por ejemplo dos combis), agrégalos aquí. Apaga el que hoy no abre: el bot solo ofrece los abiertos.
                                    Al aceptar un pedido para recoger, el punto lo eliges tú en el punto de venta.
                                </p>
                            </div>
                            {points.map(p => (
                                <div key={p.id} className={`bot-prod${p.open ? '' : ' is-off'}`}>
                                    <span className="bot-prod__name">
                                        {p.name}
                                        {p.description && <span className="bot-prod__price">{p.description}</span>}
                                    </span>
                                    <span className="bot-cat__right">
                                        <Button size="sm" variant="plain" onClick={() => setPointForm({ id: p.id, name: p.name, description: p.description })}>Editar</Button>
                                        <Button size="sm" variant="plain" onClick={() => removePoint(p.id)}>Quitar</Button>
                                        <Switch label={`${p.name} abierto hoy`} checked={p.open} onChange={v => savePoints(points.map(x => (x.id === p.id ? { ...x, open: v } : x)))} />
                                    </span>
                                </div>
                            ))}
                            {points.length > 0 && points.every(p => !p.open) && (
                                <InlineAlert tone="warning" title="Todos tus puntos están cerrados">
                                    El bot dirá que hoy no se recoge. Los pedidos a domicilio siguen igual.
                                </InlineAlert>
                            )}
                            {pointForm ? (
                                <div className="bot-stack">
                                    <FormField label="Nombre del punto" htmlFor="bot-point-name">
                                        <Input id="bot-point-name" maxLength={40} value={pointForm.name} placeholder="Ej. Centro"
                                            onChange={e => setPointForm({ ...pointForm, name: e.target.value })} />
                                    </FormField>
                                    <FormField label="Cómo llegar" htmlFor="bot-point-desc" hint="Lo que el cliente lee: tipo de lugar y referencia.">
                                        <Input id="bot-point-desc" maxLength={160} value={pointForm.description} placeholder="Ej. Hamburguesería móvil (combi) en el centro, adelante de la farmacia"
                                            onChange={e => setPointForm({ ...pointForm, description: e.target.value })} />
                                    </FormField>
                                    <div className="bot-tools">
                                        <Button variant="primary" onClick={submitPoint} loading={savingPoint} disabled={!pointForm.name.trim()}>{pointForm.id ? 'Guardar punto' : 'Agregar punto'}</Button>
                                        <Button variant="secondary" onClick={() => setPointForm(null)} disabled={savingPoint}>Cancelar</Button>
                                    </div>
                                </div>
                            ) : points.length < 6 && (
                                <div className="bot-tools">
                                    <Button variant="secondary" leadingIcon="plus" onClick={() => setPointForm({ id: null, name: '', description: '' })}>Agregar punto</Button>
                                </div>
                            )}
                            <FormField label="Tiempo que dice el bot si le preguntan cuánto tarda" htmlFor="bot-eta" hint="Es un rango aproximado. Si el pedido va más rápido, tú le avisas por WhatsApp.">
                                <Input id="bot-eta" maxLength={60} value={eta} placeholder={DEFAULT_ETA} onChange={e => setEtaDraft(e.target.value)} />
                            </FormField>
                            {eta.trim() !== bot.eta.trim() && (
                                <div className="bot-tools">
                                    <Button variant="primary" onClick={saveEta} loading={savingEta}>Guardar tiempo</Button>
                                    <Button variant="secondary" onClick={() => setEtaDraft(null)} disabled={savingEta}>Descartar</Button>
                                </div>
                            )}
                        </div>
                    </Card>

                    <Card>
                        <div className="bot-stack">
                            <div>
                                <h3 className="bot-heading">Ingredientes</h3>
                                <p className="bot-note">
                                    Para productos que llevan «todo» (como las hamburguesas), el bot pregunta si va con todos los ingredientes o sin alguno, y lo anota en la orden.
                                </p>
                            </div>
                            <FormField label="Ingredientes" htmlFor="bot-ingredients" hint="Sepáralos con coma. Déjalo vacío si no quieres que pregunte.">
                                <Input id="bot-ingredients" maxLength={400} value={ingredients} placeholder="Ej. tomate, cebolla, aderezos, jamón, queso amarillo, quesillo, tocino, piña y mayonesa"
                                    onChange={e => setIngDraft(e.target.value)} />
                            </FormField>
                            {ingredients.trim() !== bot.ingredients.trim() && (
                                <div className="bot-tools">
                                    <Button variant="primary" onClick={saveIngredients} loading={savingIng}>Guardar ingredientes</Button>
                                    <Button variant="secondary" onClick={() => setIngDraft(null)} disabled={savingIng}>Descartar</Button>
                                </div>
                            )}
                            {bot.ingredients.trim() !== '' && (cats || []).length > 0 && (
                                <>
                                    <p className="bot-note">¿En qué categorías preguntar por los ingredientes?</p>
                                    {(cats || []).map(c => (
                                        <div key={c.id} className="bot-prod">
                                            <span className="bot-prod__name">{c.name}</span>
                                            <Switch label={`Preguntar ingredientes en ${c.name}`} checked={ingCats.has(c.id)} onChange={v => toggleIngCategory(c.id, v)} />
                                        </div>
                                    ))}
                                </>
                            )}
                        </div>
                    </Card>

                    <Card>
                        <div className="bot-menu">
                            <div>
                                <h3 className="bot-heading">Menú de hoy</h3>
                                <p className="bot-note">
                                    Apaga lo que hoy no tienes. El bot dirá que hoy no lo hay y no lo ofrecerá. Tu menú del punto de venta no cambia.
                                </p>
                            </div>
                            {cats === null ? (
                                <LoadingState inline label="Cargando tu menú…" />
                            ) : groups.length === 0 ? (
                                <p className="bot-note">Todavía no tienes productos en el menú.</p>
                            ) : (
                                <>
                                    <div className="bot-menu__actions">
                                        <Badge tone={offCount ? 'warning' : 'success'}>{offCount ? `${offCount} apagados hoy` : 'Todo el menú activo'}</Badge>
                                        {offCount > 0 && <Button size="sm" variant="secondary" onClick={allOn}>Activar todo el menú</Button>}
                                    </div>
                                    {groups.map(g => {
                                        const catOff = !!g.id && offCats.has(g.id)
                                        return (
                                            <div key={g.id || 'otros'} className={`bot-cat${catOff ? ' is-off' : ''}`}>
                                                <div className="bot-cat__head">
                                                    <span className="bot-cat__title">{g.name}</span>
                                                    <span className="bot-cat__right">
                                                        {g.id && groups.length > 1 && (
                                                            <Button size="sm" variant="plain" onClick={() => onlyThis(g.id as string)}>Solo esta</Button>
                                                        )}
                                                        {g.id && (
                                                            <Switch label={`Categoría ${g.name}`} checked={!catOff} onChange={v => toggleCategory(g.id as string, v)} />
                                                        )}
                                                    </span>
                                                </div>
                                                {g.items.map(p => {
                                                    const prodOff = off.has(p.id) || catOff
                                                    return (
                                                        <div key={p.id} className={`bot-prod${prodOff ? ' is-off' : ''}`}>
                                                            <span className="bot-prod__name">
                                                                {p.name}
                                                                <span className="bot-prod__price">${Number(p.price).toFixed(2)}</span>
                                                            </span>
                                                            <Switch label={p.name} checked={!prodOff} disabled={catOff} onChange={v => toggleProduct(p.id, v)} />
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                        )
                                    })}
                                </>
                            )}
                        </div>
                    </Card>

                    <Card>
                        <div className="bot-stack">
                            <div>
                                <h3 className="bot-heading">Probar el bot</h3>
                                <p className="bot-note">Escribe como si fueras un cliente. No se manda nada por WhatsApp.</p>
                            </div>
                            <div className="bot-chat" ref={chatRef} aria-live="polite" aria-label="Conversación de prueba">
                                {lines.length === 0 && <p className="bot-chat__empty">Prueba con «hola» o «¿tienen servicio?»</p>}
                                {lines.map((l, i) => (
                                    <div key={i} className={`bot-msg bot-msg--${l.from}`}>{l.from === 'bot' ? waFormat(l.text) : l.text}</div>
                                ))}
                                {busy && <div className="bot-msg bot-msg--note">Escribiendo…</div>}
                            </div>
                            <form className="bot-send" onSubmit={e => { e.preventDefault(); void send(false) }}>
                                <Input aria-label="Mensaje de prueba" placeholder="Escribe un mensaje…" value={msg} onChange={e => setMsg(e.target.value)} autoComplete="off" maxLength={500} />
                                <Button type="submit" variant="primary" leadingIcon="send" loading={busy} disabled={!msg.trim()}>Enviar</Button>
                            </form>
                            <div className="bot-tools">
                                <Button size="sm" variant="secondary" leadingIcon="pin" onClick={() => send(true)} disabled={busy}>Enviar mi ubicación</Button>
                                <Button size="sm" variant="plain" onClick={resetChat} disabled={busy || lines.length === 0}>Empezar otra conversación</Button>
                            </div>
                        </div>
                    </Card>
                </>
            )}
        </Section>
    )
}
