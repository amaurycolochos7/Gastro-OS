'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { DEFAULT_TEMPLATES, SAMPLE_DATA, TEMPLATE_VARS, WA_KINDS, renderTemplate, type WaKind } from '@/lib/whatsapp/templates'
import { formatPhone, normalizePhone } from '@/lib/whatsapp/phone'
import { WaCodeLink, type WaLinkStatus } from './WaPair'
import { BotSettings } from './BotSettings'
import { botSettingsFromRow } from '@/lib/whatsapp/chatbot/types'
import s from './whatsapp.module.css'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { Button } from '@/components/ui/Button'
import { Card, DataTable, ListRow } from '@/components/ui/Data'
import { FormField, Input, Switch, Textarea } from '@/components/ui/Field'
import { Badge, BadgeTone, EmptyState, LoadingState, StatusIndicator } from '@/components/ui/Feedback'

type StatusResponse = {
    service: 'unconfigured' | 'down' | 'up' | 'error'
    status?: WaLinkStatus & { phoneNumber?: string | null; pushname?: string | null }
    code?: string | null
    codePhone?: string | null
    pairMsg?: string | null
    error?: string
}

type Settings = {
    enabled: boolean
    linked_phone: string | null
    summary_enabled: boolean
    ready_enabled: boolean
    dispatched_enabled: boolean
    receipt_enabled: boolean
    summary_template: string | null
    ready_template: string | null
    dispatched_template: string | null
    receipt_template: string | null
    /** Teléfonos (10 dígitos) que reciben el reporte al cerrar un turno de caja. */
    report_phones: string[]
    // Bot conversacional (ver BotSettings.tsx)
    bot_enabled: boolean
    bot_delivery: boolean
    bot_pickup: boolean
    bot_ask_change: boolean
    bot_upsell: boolean
    bot_notes: string | null
    bot_off_product_ids: string[]
    bot_off_category_ids: string[]
    bot_ingredients: string | null
    bot_ingredient_category_ids: string[]
    bot_pickup_points: unknown[]
    bot_eta: string | null
}

type OutboxRow = {
    id: string
    kind: WaKind
    phone: string
    status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped'
    last_error: string | null
    created_at: string
    sent_at: string | null
    orders: { folio: string; customer_name: string | null } | null
}

const DEFAULT_SETTINGS: Settings = {
    enabled: true, linked_phone: null,
    summary_enabled: true, ready_enabled: true, dispatched_enabled: true, receipt_enabled: true,
    summary_template: null, ready_template: null, dispatched_template: null, receipt_template: null,
    report_phones: [],
    bot_enabled: false, bot_delivery: true, bot_pickup: true, bot_ask_change: true, bot_upsell: true,
    bot_notes: null, bot_off_product_ids: [], bot_off_category_ids: [], bot_ingredients: null, bot_ingredient_category_ids: [], bot_pickup_points: [], bot_eta: null,
}

const STATUS_LABEL: Record<OutboxRow['status'], string> = {
    sent: 'Enviado', pending: 'En espera', sending: 'Enviando', failed: 'Falló', skipped: 'Omitido',
}
const KIND_LABEL: Record<WaKind, string> = { summary: 'Resumen', ready: 'Listo', dispatched: 'En camino', receipt: 'Ticket' }

/** Vista previa como la pinta WhatsApp: *negritas* y _cursivas_. */
function waFormat(text: string) {
    return text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((part, i) =>
        /^\*[^*]+\*$/.test(part) ? <strong key={i}>{part.slice(1, -1)}</strong>
            : /^_[^_]+_$/.test(part) ? <em key={i}>{part.slice(1, -1)}</em>
                : part)
}

/** "5219611234567" → "961 123 4567" */
const prettyLinked = (n: string | null | undefined) => (n ? formatPhone(String(n).replace(/\D/g, '').slice(-10)) : '')

export default function WhatsAppSettingsPage() {
    const { businessId, businessName, role } = useBusiness()
    const { confirm, alert } = useDialog()
    const supabase = useMemo(() => createClient(), [])

    const [st, setSt] = useState<StatusResponse | null>(null)
    const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
    const [drafts, setDrafts] = useState<Record<WaKind, string>>({ ...DEFAULT_TEMPLATES })
    const [savingTemplates, setSavingTemplates] = useState(false)
    const [history, setHistory] = useState<OutboxRow[]>([])
    const [testPhone, setTestPhone] = useState('')
    const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null)
    const [testing, setTesting] = useState(false)
    const [loggingOut, setLoggingOut] = useState(false)
    const [reportPhone, setReportPhone] = useState('')
    const [reportError, setReportError] = useState<string | null>(null)

    const isOwner = role === 'OWNER'
    const connected = st?.service === 'up' && !!st.status?.isConnected

    // ── Estado del bot (sondeo) ──
    const loadStatus = useCallback(async () => {
        try {
            const r = await fetch('/api/whatsapp/status', { cache: 'no-store' })
            if (r.ok) setSt(await r.json())
        } catch {
            setSt({ service: 'down' })
        }
    }, [])

    useEffect(() => {
        if (!isOwner) return
        const first = setTimeout(loadStatus, 0)
        // Mientras se vincula se pregunta seguido (el código cambia); ya conectado, de vez en cuando.
        const t = setInterval(loadStatus, connected ? 20_000 : 3_000)
        return () => { clearTimeout(first); clearInterval(t) }
    }, [isOwner, connected, loadStatus])

    // ── Ajustes e historial ──
    const loadSettings = useCallback(async () => {
        if (!businessId) return
        const { data } = await supabase.from('wa_settings').select('*').eq('business_id', businessId).maybeSingle()
        const next = { ...DEFAULT_SETTINGS, ...(data ?? {}) } as Settings
        setSettings(next)
        setDrafts({
            summary: next.summary_template || DEFAULT_TEMPLATES.summary,
            ready: next.ready_template || DEFAULT_TEMPLATES.ready,
            dispatched: next.dispatched_template || DEFAULT_TEMPLATES.dispatched,
            receipt: next.receipt_template || DEFAULT_TEMPLATES.receipt,
        })
        if (next.linked_phone) setTestPhone(prev => prev || next.linked_phone || '')
    }, [businessId, supabase])

    const loadHistory = useCallback(async () => {
        if (!businessId) return
        const { data } = await supabase
            .from('wa_outbox')
            .select('id, kind, phone, status, last_error, created_at, sent_at, orders(folio, customer_name)')
            .eq('business_id', businessId)
            .order('created_at', { ascending: false })
            .limit(30)
        setHistory((data as unknown as OutboxRow[]) ?? [])
    }, [businessId, supabase])

    useEffect(() => {
        if (!isOwner) return
        const first = setTimeout(() => { loadSettings(); loadHistory() }, 0)
        const t = setInterval(loadHistory, 10_000)
        return () => { clearTimeout(first); clearInterval(t) }
    }, [isOwner, loadSettings, loadHistory])

    const saveSettings = async (patch: Partial<Settings>) => {
        if (!businessId) return false
        const previous = settings
        setSettings(cur => ({ ...cur, ...patch }))
        const { error } = await supabase
            .from('wa_settings')
            .upsert({ business_id: businessId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'business_id' })
        if (error) {
            setSettings(previous)
            await alert({ title: 'No se pudo guardar', message: error.message, variant: 'warning' })
            return false
        }
        return true
    }

    const saveTemplates = async () => {
        setSavingTemplates(true)
        // Si el texto es el de fábrica se guarda NULL: así, si mejoramos el texto por defecto, le llega solo.
        const val = (k: WaKind) => (drafts[k].trim() === DEFAULT_TEMPLATES[k].trim() || !drafts[k].trim() ? null : drafts[k])
        await saveSettings({ summary_template: val('summary'), ready_template: val('ready'), dispatched_template: val('dispatched'), receipt_template: val('receipt') })
        setSavingTemplates(false)
    }

    const templatesDirty = WA_KINDS.some(({ kind }) =>
        drafts[kind] !== (settings[`${kind}_template`] || DEFAULT_TEMPLATES[kind]))

    const MAX_REPORT_PHONES = 5
    const addReportPhone = async () => {
        const phone = normalizePhone(reportPhone)
        if (!phone) { setReportError('Escribe los 10 dígitos del número.'); return }
        if (settings.report_phones.includes(phone)) { setReportError('Ese número ya recibe el reporte.'); return }
        if (settings.report_phones.length >= MAX_REPORT_PHONES) { setReportError(`Máximo ${MAX_REPORT_PHONES} números.`); return }
        setReportError(null)
        if (await saveSettings({ report_phones: [...settings.report_phones, phone] })) setReportPhone('')
    }
    const removeReportPhone = async (phone: string) => {
        const ok = await confirm({
            title: 'Quitar número',
            message: `${formatPhone(phone)} dejará de recibir el reporte de cierre de turno.`,
            confirmText: 'Quitar',
            variant: 'danger',
        })
        if (ok) await saveSettings({ report_phones: settings.report_phones.filter(p => p !== phone) })
    }

    // ── Acciones ──
    const requestCode = async (phone: string) => {
        try {
            const r = await fetch('/api/whatsapp/pair', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone }),
            })
            const data = await r.json()
            if (data.ok) { loadStatus(); loadSettings() }
            return data as { ok: boolean; error?: string }
        } catch {
            return { ok: false, error: 'No hay conexión. Revisa tu internet.' }
        }
    }

    const sendTest = async () => {
        setTesting(true); setTestMsg(null)
        try {
            const r = await fetch('/api/whatsapp/test', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: testPhone }),
            })
            const data = await r.json()
            setTestMsg(data.ok ? { ok: true, text: 'Enviado. Revisa ese WhatsApp.' } : { ok: false, text: data.error || 'No se pudo enviar.' })
        } catch {
            setTestMsg({ ok: false, text: 'No hay conexión. Revisa tu internet.' })
        }
        setTesting(false)
    }

    const logout = async () => {
        const ok = await confirm({
            title: 'Desconectar WhatsApp',
            message: 'Se dejarán de mandar los avisos a tus clientes hasta que vuelvas a conectar un número.',
            confirmText: 'Desconectar',
            variant: 'danger',
        })
        if (!ok) return
        setLoggingOut(true)
        const r = await fetch('/api/whatsapp/logout', { method: 'POST' }).then(x => x.json()).catch(() => ({ ok: false }))
        setLoggingOut(false)
        if (!r.ok) await alert({ title: 'No se pudo desconectar', message: r.error || 'Intenta de nuevo.', variant: 'warning' })
        loadStatus()
    }

    const retry = async (id: string) => {
        const r = await fetch('/api/whatsapp/retry', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
        }).then(x => x.json()).catch(() => ({ ok: false }))
        if (!r.ok) await alert({ title: 'No se pudo reintentar', message: r.error || 'Intenta de nuevo.', variant: 'warning' })
        loadHistory()
    }

    // ── Render ──
    if (!isOwner) {
        return (
            <Page>
                <EmptyState icon="lock" title="No tienes acceso a esta sección" description="Solo el propietario puede configurar WhatsApp." />
            </Page>
        )
    }

    const sample = { ...SAMPLE_DATA, businessName: businessName || SAMPLE_DATA.businessName }
    const PILL_TONE: Record<OutboxRow['status'], BadgeTone> = { sent: 'success', pending: 'neutral', sending: 'info', failed: 'danger', skipped: 'warning' }
    const when = (row: OutboxRow) => new Date(row.sent_at ?? row.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

    return (
        <Page width="narrow" className={s.wa}>
            <PageHeader title="WhatsApp" subtitle="Avisos automáticos a tus clientes cuando el pedido trae su número." />

            {/* ── Conexión ── */}
            <Section title="Conexión" id="conexion">
                <Card>
                    {!st ? (
                        <LoadingState inline label="Revisando tu WhatsApp…" />
                    ) : st.service === 'unconfigured' ? (
                        <EmptyState compact icon="message" title="WhatsApp todavía no está disponible" description="El servicio de WhatsApp no está activado para esta instalación. Contacta a soporte para activarlo." />
                    ) : st.service === 'down' || st.service === 'error' ? (
                        <EmptyState compact icon="wifiOff" title="El servicio de WhatsApp no responde" description="Puede estar reiniciándose. Esta pantalla vuelve a intentar sola en unos segundos." />
                    ) : connected ? (
                        <div className="stack">
                            <div className={s.connected}>
                                <StatusIndicator tone="ok" label="Conectado" />
                                <span className={s.muted}>
                                    {st.status?.pushname ? `${st.status.pushname} · ` : ''}
                                    {prettyLinked(st.status?.phoneNumber) || prettyLinked(settings.linked_phone)}
                                </span>
                            </div>
                            <FormField label="Mandar un mensaje de prueba a" htmlFor="wa-test" error={testMsg && !testMsg.ok ? testMsg.text : undefined} hint={testMsg?.ok ? testMsg.text : undefined}>
                                <div className="wa-test-row">
                                    <Input id="wa-test" type="tel" inputMode="tel" placeholder="961 123 4567" value={testPhone} onChange={e => setTestPhone(e.target.value)} leadingIcon="phone" />
                                    <Button variant="secondary" loading={testing} disabled={testPhone.replace(/\D/g, '').length < 10} onClick={sendTest} leadingIcon="send">
                                        Enviar prueba
                                    </Button>
                                </div>
                            </FormField>
                            <div>
                                <Button variant="danger-tinted" size="sm" onClick={logout} loading={loggingOut}>Desconectar WhatsApp</Button>
                            </div>
                        </div>
                    ) : (
                        <WaCodeLink
                            st={st.status}
                            code={st.code}
                            codePhone={st.codePhone}
                            pairMsg={st.pairMsg}
                            defaultPhone={settings.linked_phone ?? ''}
                            request={requestCode}
                        />
                    )}
                </Card>
            </Section>

            {/* ── Avisos automáticos ── */}
            <Section title="Avisos automáticos" description="Solo se mandan cuando el pedido tiene el teléfono del cliente. Sin teléfono, no se manda nada." id="avisos">
                <div className="ui-settings">
                    <div className="ui-settings__row">
                        <span className="ui-setting__text">
                            <label className="ui-setting__title" htmlFor="wa-enabled">Activar avisos</label>
                            <span className="ui-setting__desc">Interruptor general de todos los avisos.</span>
                        </span>
                        <Switch id="wa-enabled" label="Activar avisos" checked={settings.enabled} onChange={v => saveSettings({ enabled: v })} />
                    </div>
                    {WA_KINDS.map(({ kind, title, when: whenText }) => {
                        const on = settings[`${kind}_enabled`]
                        return (
                            <div key={kind} className={`ui-settings__row wa-kind${settings.enabled ? '' : ' is-muted'}`}>
                                <div className="wa-kind__head">
                                    <span className="ui-setting__text">
                                        <label className="ui-setting__title" htmlFor={`wa-${kind}`}>{title}</label>
                                        <span className="ui-setting__desc">{whenText}</span>
                                    </span>
                                    <Switch id={`wa-${kind}`} label={title} checked={on} disabled={!settings.enabled}
                                        onChange={v => saveSettings({ [`${kind}_enabled`]: v } as Partial<Settings>)} />
                                </div>
                                {on && (
                                    <div className="wa-kind__body">
                                        <div className={s.editor}>
                                            <Textarea className={s.textarea} value={drafts[kind]} aria-label={`Texto: ${title}`}
                                                onChange={e => setDrafts(d => ({ ...d, [kind]: e.target.value }))} />
                                            <div className={s.bubble} aria-label="Vista previa">{waFormat(renderTemplate(drafts[kind] || DEFAULT_TEMPLATES[kind], sample))}</div>
                                        </div>
                                        <div className={s.vars}>
                                            {TEMPLATE_VARS.filter(v => kind === 'summary' || (v.key !== '{productos}' && v.key !== '{siguiente}' && v.key !== '{total}')).map(v => (
                                                <button key={v.key} type="button" className="ui-chip" title={v.label}
                                                    onClick={() => setDrafts(d => ({ ...d, [kind]: `${d[kind]}${d[kind].endsWith(' ') || d[kind].endsWith('\n') ? '' : ' '}${v.key}` }))}>
                                                    {v.key}
                                                </button>
                                            ))}
                                            {drafts[kind] !== DEFAULT_TEMPLATES[kind] && (
                                                <button type="button" className="ui-link" onClick={() => setDrafts(d => ({ ...d, [kind]: DEFAULT_TEMPLATES[kind] }))}>
                                                    Restaurar texto original
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
                {templatesDirty && (
                    <div className="wa-save-bar">
                        <span className={s.muted}>Tienes cambios sin guardar en los textos.</span>
                        <Button variant="secondary" onClick={loadSettings} disabled={savingTemplates}>Descartar</Button>
                        <Button variant="primary" onClick={saveTemplates} loading={savingTemplates}>Guardar textos</Button>
                    </div>
                )}
            </Section>

            {/* ── Bot conversacional ── */}
            <BotSettings
                bot={botSettingsFromRow(settings as unknown as Record<string, unknown>)}
                connected={connected}
                saveSettings={saveSettings}
                onToggled={loadSettings}
            />

            {/* ── Reporte de cierre de turno ── */}
            <Section
                title="Reporte de cierre de turno"
                description="Cuando un cajero cierra su turno, se manda a estos números lo vendido, el consumo del personal y el cuadre de caja."
                id="reporte"
            >
                <Card>
                    {settings.report_phones.length === 0 ? (
                        <EmptyState compact icon="send" title="Aún no hay números" description="Agrega el tuyo para recibir el resumen de cada turno." />
                    ) : (
                        <div className="ui-list">
                            {settings.report_phones.map(p => (
                                <ListRow
                                    key={p}
                                    icon="phone"
                                    title={formatPhone(p)}
                                    subtitle="Recibe el reporte de cada turno"
                                    trailing={<Button size="sm" variant="plain" leadingIcon="trash" onClick={() => removeReportPhone(p)}>Quitar</Button>}
                                />
                            ))}
                        </div>
                    )}
                    <form className="ui-form shift-add-form" onSubmit={(e) => { e.preventDefault(); addReportPhone() }}>
                        <FormField label="Agregar número" htmlFor="wa-report-phone" error={reportError} hint="10 dígitos, con WhatsApp.">
                            <Input id="wa-report-phone" type="tel" inputMode="tel" placeholder="961 123 4567" value={reportPhone}
                                onChange={(e) => { setReportPhone(e.target.value); setReportError(null) }} autoComplete="off" />
                        </FormField>
                        <div>
                            <Button type="submit" variant="secondary" leadingIcon="plus" disabled={!reportPhone.trim()}>Agregar número</Button>
                        </div>
                    </form>
                </Card>
            </Section>

            {/* ── Historial ── */}
            <Section title="Últimos avisos" id="historial">
                <DataTable<OutboxRow>
                    caption="Últimos avisos enviados"
                    rows={history}
                    rowKey={(r) => r.id}
                    empty={<EmptyState compact icon="message" title="Sin avisos todavía" description="Aquí verás cada aviso que se mande a tus clientes." />}
                    columns={[
                        { key: 'folio', header: 'Pedido', render: (r) => <strong>{r.orders?.folio ?? '—'}</strong> },
                        { key: 'kind', header: 'Aviso', render: (r) => KIND_LABEL[r.kind] },
                        { key: 'customer', header: 'Cliente', render: (r) => (<>{r.orders?.customer_name || '—'}<span className={s.errText}>{formatPhone(r.phone)}</span></>) },
                        { key: 'status', header: 'Estado', render: (r) => (<><Badge tone={PILL_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>{r.last_error && r.status !== 'sent' && <span className={s.errText}>{r.last_error}</span>}</>) },
                        { key: 'time', header: 'Hora', muted: true, render: (r) => <span className="tabular">{when(r)}</span> },
                        {
                            key: 'retry', header: <span className="sr-only">Acciones</span>, render: (r) => (r.status === 'failed' || r.status === 'skipped')
                                ? <Button size="sm" variant="plain" leadingIcon="refresh" onClick={() => retry(r.id)}>Reintentar</Button> : null,
                        },
                    ]}
                    renderMobile={(r) => (
                        <ListRow
                            title={`${r.orders?.folio ?? '—'} · ${KIND_LABEL[r.kind]}`}
                            subtitle={`${r.orders?.customer_name || formatPhone(r.phone)} · ${when(r)}${r.last_error && r.status !== 'sent' ? ` · ${r.last_error}` : ''}`}
                            trailing={(r.status === 'failed' || r.status === 'skipped')
                                ? <Button size="sm" variant="plain" onClick={() => retry(r.id)}>Reintentar</Button>
                                : <Badge tone={PILL_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>}
                        />
                    )}
                />
            </Section>
        </Page>
    )
}
