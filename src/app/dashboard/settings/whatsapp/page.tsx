'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { DEFAULT_TEMPLATES, SAMPLE_DATA, TEMPLATE_VARS, WA_KINDS, renderTemplate, type WaKind } from '@/lib/whatsapp/templates'
import { formatPhone } from '@/lib/whatsapp/phone'
import { WaCodeLink, type WaLinkStatus } from './WaPair'
import s from './whatsapp.module.css'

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
    summary_template: string | null
    ready_template: string | null
    dispatched_template: string | null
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
    summary_enabled: true, ready_enabled: true, dispatched_enabled: true,
    summary_template: null, ready_template: null, dispatched_template: null,
}

const STATUS_LABEL: Record<OutboxRow['status'], string> = {
    sent: 'Enviado', pending: 'En espera', sending: 'Enviando', failed: 'Falló', skipped: 'Omitido',
}
const KIND_LABEL: Record<WaKind, string> = { summary: 'Resumen', ready: 'Listo', dispatched: 'En camino' }

/** Vista previa como la pinta WhatsApp: *negritas* y _cursivas_. */
function waFormat(text: string) {
    return text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((part, i) =>
        /^\*[^*]+\*$/.test(part) ? <strong key={i}>{part.slice(1, -1)}</strong>
            : /^_[^_]+_$/.test(part) ? <em key={i}>{part.slice(1, -1)}</em>
                : part)
}

/** "5219611234567" → "961 123 4567" */
const prettyLinked = (n: string | null | undefined) => (n ? formatPhone(String(n).replace(/\D/g, '').slice(-10)) : '')

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
    return (
        <label className={s.switch}>
            <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
            <span />
        </label>
    )
}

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
        await saveSettings({ summary_template: val('summary'), ready_template: val('ready'), dispatched_template: val('dispatched') })
        setSavingTemplates(false)
    }

    const templatesDirty = WA_KINDS.some(({ kind }) =>
        drafts[kind] !== (settings[`${kind}_template`] || DEFAULT_TEMPLATES[kind]))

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
            <div className="team-page">
                <div className="card empty-state">
                    <p className="text-muted">Solo el dueño puede configurar WhatsApp.</p>
                    <Link href="/dashboard" className="btn btn-primary">Volver al inicio</Link>
                </div>
            </div>
        )
    }

    const sample = { ...SAMPLE_DATA, businessName: businessName || SAMPLE_DATA.businessName }

    return (
        <div className={`team-page ${s.wa}`}>
            <div className="page-header">
                <div>
                    <Link href="/dashboard" className="back-link">← Volver</Link>
                    <h1>WhatsApp</h1>
                    <p className="text-muted">Avisos automáticos a tus clientes cuando el pedido trae su número.</p>
                </div>
            </div>

            {/* ── Conexión ── */}
            <div className="card">
                {!st ? (
                    <p className="text-muted">Revisando tu WhatsApp…</p>
                ) : st.service === 'unconfigured' ? (
                    <>
                        <p className={s.headline}>WhatsApp todavía no está disponible</p>
                        <p className={s.muted}>Falta configurar el servicio de WhatsApp en el servidor (WHATSAPP_BOT_URL y WHATSAPP_BOT_API_KEY).</p>
                    </>
                ) : st.service === 'down' || st.service === 'error' ? (
                    <>
                        <p className={s.headline}>El servicio de WhatsApp no responde</p>
                        <p className={s.muted}>Puede estar reiniciándose. Esta pantalla vuelve a intentar sola en unos segundos.</p>
                    </>
                ) : connected ? (
                    <>
                        <div className={s.connected}>
                            <span className={s.dot} aria-hidden />
                            <div>
                                <p className={s.headline}>Conectado</p>
                                <p className={s.muted}>
                                    {st.status?.pushname ? `${st.status.pushname} · ` : ''}
                                    {prettyLinked(st.status?.phoneNumber) || prettyLinked(settings.linked_phone)}
                                </p>
                            </div>
                        </div>
                        <div className="form-group" style={{ maxWidth: 420, marginTop: 'var(--spacing-md)' }}>
                            <label className="form-label" htmlFor="wa-test">Mandar un mensaje de prueba a</label>
                            <div className={s.row} style={{ marginTop: 0 }}>
                                <input id="wa-test" className="form-input" style={{ flex: 1, minWidth: 160 }} type="tel" inputMode="tel"
                                    placeholder="961 123 4567" value={testPhone} onChange={e => setTestPhone(e.target.value)} />
                                <button className="btn btn-secondary" disabled={testing || testPhone.replace(/\D/g, '').length < 10} onClick={sendTest}>
                                    {testing ? 'Enviando…' : 'Enviar prueba'}
                                </button>
                            </div>
                            {testMsg && <p className={testMsg.ok ? s.muted : s.error}>{testMsg.text}</p>}
                        </div>
                        <button className="btn btn-danger btn-sm" onClick={logout} disabled={loggingOut} style={{ marginTop: 'var(--spacing-sm)' }}>
                            {loggingOut ? 'Desconectando…' : 'Desconectar WhatsApp'}
                        </button>
                    </>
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
            </div>

            {/* ── Avisos automáticos ── */}
            <div className="card" style={{ marginTop: 'var(--spacing-lg)' }}>
                <div className={s.kindHead}>
                    <div>
                        <p className={s.headline}>Avisos automáticos</p>
                        <p className={s.muted}>
                            Solo se mandan cuando el pedido tiene el teléfono del cliente. Sin teléfono, no se manda nada.
                        </p>
                    </div>
                    <Switch label="Activar avisos" checked={settings.enabled} onChange={v => saveSettings({ enabled: v })} />
                </div>

                <div style={{ marginTop: 'var(--spacing-md)', opacity: settings.enabled ? 1 : 0.5 }}>
                    {WA_KINDS.map(({ kind, title, when }) => {
                        const on = settings[`${kind}_enabled`]
                        return (
                            <div key={kind} className={s.kind}>
                                <div className={s.kindHead}>
                                    <div>
                                        <p className={s.kindTitle}>{title}</p>
                                        <p className={s.kindWhen}>{when}</p>
                                    </div>
                                    <Switch label={title} checked={on} disabled={!settings.enabled}
                                        onChange={v => saveSettings({ [`${kind}_enabled`]: v } as Partial<Settings>)} />
                                </div>
                                {on && (
                                    <>
                                        <div className={s.editor}>
                                            <textarea className={s.textarea} value={drafts[kind]} aria-label={`Texto: ${title}`}
                                                onChange={e => setDrafts(d => ({ ...d, [kind]: e.target.value }))} />
                                            <div className={s.bubble} aria-label="Vista previa">{waFormat(renderTemplate(drafts[kind] || DEFAULT_TEMPLATES[kind], sample))}</div>
                                        </div>
                                        <div className={s.vars}>
                                            {TEMPLATE_VARS.filter(v => kind === 'summary' || (v.key !== '{productos}' && v.key !== '{siguiente}' && v.key !== '{total}')).map(v => (
                                                <button key={v.key} type="button" className={s.varChip} title={v.label}
                                                    onClick={() => setDrafts(d => ({ ...d, [kind]: `${d[kind]}${d[kind].endsWith(' ') || d[kind].endsWith('\n') ? '' : ' '}${v.key}` }))}>
                                                    {v.key}
                                                </button>
                                            ))}
                                            {drafts[kind] !== DEFAULT_TEMPLATES[kind] && (
                                                <button type="button" className={s.linkBtn} onClick={() => setDrafts(d => ({ ...d, [kind]: DEFAULT_TEMPLATES[kind] }))}>
                                                    Restaurar texto original
                                                </button>
                                            )}
                                        </div>
                                    </>
                                )}
                            </div>
                        )
                    })}
                </div>
                {templatesDirty && (
                    <div className={s.row}>
                        <button className="btn btn-primary" onClick={saveTemplates} disabled={savingTemplates}>
                            {savingTemplates ? 'Guardando…' : 'Guardar textos'}
                        </button>
                        <button className="btn btn-secondary" onClick={loadSettings} disabled={savingTemplates}>Descartar</button>
                    </div>
                )}
            </div>

            {/* ── Historial ── */}
            <div className="card" style={{ marginTop: 'var(--spacing-lg)' }}>
                <p className={s.headline}>Últimos avisos</p>
                {history.length === 0 ? (
                    <p className={s.muted}>Aquí verás cada aviso que se mande a tus clientes.</p>
                ) : (
                    <div className={s.tableWrap} style={{ marginTop: 'var(--spacing-sm)' }}>
                        <table className={s.table}>
                            <thead>
                                <tr><th>Pedido</th><th>Aviso</th><th>Cliente</th><th>Estado</th><th>Hora</th><th /></tr>
                            </thead>
                            <tbody>
                                {history.map(row => (
                                    <tr key={row.id}>
                                        <td>{row.orders?.folio ?? '—'}</td>
                                        <td>{KIND_LABEL[row.kind]}</td>
                                        <td>
                                            {row.orders?.customer_name || '—'}
                                            <span className={s.errText}>{formatPhone(row.phone)}</span>
                                        </td>
                                        <td>
                                            <span className={`${s.pill} ${s[`pill_${row.status}`]}`}>{STATUS_LABEL[row.status]}</span>
                                            {row.last_error && row.status !== 'sent' && <span className={s.errText}>{row.last_error}</span>}
                                        </td>
                                        <td>{new Date(row.sent_at ?? row.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</td>
                                        <td>
                                            {(row.status === 'failed' || row.status === 'skipped') && (
                                                <button className={s.linkBtn} onClick={() => retry(row.id)}>Reintentar</button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    )
}
