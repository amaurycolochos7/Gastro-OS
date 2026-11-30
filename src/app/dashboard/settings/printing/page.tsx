'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import type { PrintSettings } from '@/lib/print/ticket'
import s from './printing.module.css'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { Button, buttonClass } from '@/components/ui/Button'
import { Card, DataTable, KeyValue, ListRow } from '@/components/ui/Data'
import { FormField, Input, Select, SegmentedControl, Switch } from '@/components/ui/Field'
import { Badge, BadgeTone, EmptyState, InlineAlert, LoadingState, StatusIndicator } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'

type Agent = {
    id: string
    key_prefix: string
    last_seen_at: string | null
    printer_name: string | null
    agent_version: string | null
    connected: boolean
} | null

type Job = {
    id: string
    kind: 'ticket' | 'test'
    status: 'pending' | 'printing' | 'printed' | 'failed' | 'cancelled'
    copies: number
    attempts: number
    error: string | null
    title: string | null
    created_at: string
    printed_at: string | null
}

type SettingsResponse = {
    settings: PrintSettings
    agent: Agent
    queue: { pending: number; printing: number; failed: number }
    can_manage: boolean
}

const STATUS_LABEL: Record<Job['status'], string> = {
    pending: 'En espera', printing: 'Imprimiendo', printed: 'Impreso', failed: 'Falló', cancelled: 'Cancelado',
}

const DOWNLOAD_URL = '/descargas/GastroOS-Impresion.zip'
/** Versión del agente que imprime al instante (PowerShell abierto + escucha continua). */
const FAST_AGENT_VERSION = '1.1.0'
const olderThan = (v: string | null, min: string) => {
    if (!v) return false
    const a = v.split('.').map(Number), b = min.split('.').map(Number)
    for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0) }
    return false
}

function timeAgo(iso: string | null): string {
    if (!iso) return 'nunca'
    const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
    if (sec < 60) return `hace ${sec} s`
    const min = Math.round(sec / 60)
    if (min < 60) return `hace ${min} min`
    const h = Math.round(min / 60)
    if (h < 48) return `hace ${h} h`
    return new Date(iso).toLocaleDateString('es-MX')
}

export default function PrintingSettingsPage() {
    const { role } = useBusiness()
    const { confirm, alert } = useDialog()

    const [data, setData] = useState<SettingsResponse | null>(null)
    const [draft, setDraft] = useState<PrintSettings | null>(null)
    const [preview, setPreview] = useState('')
    const [jobs, setJobs] = useState<Job[]>([])
    const [newKey, setNewKey] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)
    const [busy, setBusy] = useState<string | null>(null)
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
    const draftLoaded = useRef(false)

    const canManage = role === 'OWNER' || role === 'ADMIN'

    const load = useCallback(async () => {
        try {
            const r = await fetch('/api/print/settings', { cache: 'no-store' })
            if (!r.ok) return
            const d: SettingsResponse = await r.json()
            setData(d)
            if (!draftLoaded.current) { setDraft(d.settings); draftLoaded.current = true }
        } catch { /* se reintenta en el siguiente sondeo */ }
    }, [])

    const loadJobs = useCallback(async () => {
        try {
            const r = await fetch('/api/print/jobs?limit=20', { cache: 'no-store' })
            if (r.ok) setJobs((await r.json()).jobs ?? [])
        } catch { /* idem */ }
    }, [])

    // Estado del agente y cola: cada 5 s (el agente late cada 3 s).
    useEffect(() => {
        const first = setTimeout(() => { load(); loadJobs() }, 0)
        const t = setInterval(() => { load(); loadJobs() }, 5_000)
        return () => { clearTimeout(first); clearInterval(t) }
    }, [load, loadJobs])

    // Vista previa con los ajustes SIN guardar (debounce de 300 ms).
    const draftJson = useMemo(() => (draft ? JSON.stringify(draft) : ''), [draft])
    useEffect(() => {
        if (!draftJson) return
        const t = setTimeout(async () => {
            try {
                const r = await fetch(`/api/print/sample?s=${encodeURIComponent(draftJson)}`, { cache: 'no-store' })
                if (r.ok) setPreview((await r.json()).text)
            } catch { /* nada */ }
        }, 300)
        return () => clearTimeout(t)
    }, [draftJson])

    const dirty = !!data && !!draft && JSON.stringify(data.settings) !== draftJson
    const set = <K extends keyof PrintSettings>(k: K, v: PrintSettings[K]) => setDraft(d => (d ? { ...d, [k]: v } : d))

    const post = async (url: string, method = 'POST', body?: unknown) => {
        const r = await fetch(url, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined,
        })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || 'Algo salió mal. Intenta de nuevo.')
        return d
    }

    const save = async () => {
        if (!draft) return
        setBusy('save'); setMsg(null)
        try {
            const d = await post('/api/print/settings', 'PUT', draft)
            setDraft(d.settings)
            await load()
            setMsg({ ok: true, text: 'Ajustes guardados.' })
        } catch (e) {
            setMsg({ ok: false, text: (e as Error).message })
        }
        setBusy(null)
    }

    const generateKey = async () => {
        if (data?.agent) {
            const ok = await confirm({
                title: 'Generar una clave nueva',
                message: 'La clave actual dejará de funcionar: tendrás que pegar la nueva en el programa de la computadora de la impresora.',
                confirmText: 'Generar nueva',
                variant: 'danger',
            })
            if (!ok) return
        }
        setBusy('key')
        try {
            const d = await post('/api/print/agent-key')
            setNewKey(d.key)
            setCopied(false)
            await load()
        } catch (e) {
            await alert({ title: 'No se pudo generar la clave', message: (e as Error).message, variant: 'warning' })
        }
        setBusy(null)
    }

    const revokeKey = async () => {
        const ok = await confirm({
            title: 'Desconectar la impresora',
            message: 'El programa de la computadora dejará de imprimir hasta que generes una clave nueva. Los tickets se imprimirán desde el navegador.',
            confirmText: 'Desconectar',
            variant: 'danger',
        })
        if (!ok) return
        setBusy('revoke')
        try { await post('/api/print/agent-key', 'DELETE'); setNewKey(null); await load() } catch (e) {
            await alert({ title: 'No se pudo desconectar', message: (e as Error).message, variant: 'warning' })
        }
        setBusy(null)
    }

    const testPrint = async () => {
        setBusy('test'); setMsg(null)
        try {
            const d = await post('/api/print/test')
            setMsg(d.agent_connected
                ? { ok: true, text: 'Ticket de prueba enviado. Debe salir en unos segundos.' }
                : { ok: false, text: 'La computadora de la impresora está desconectada: la prueba saldrá cuando se conecte.' })
            await loadJobs()
        } catch (e) {
            setMsg({ ok: false, text: (e as Error).message })
        }
        setBusy(null)
    }

    const jobAction = async (id: string, action: 'reprint' | 'cancel') => {
        try { await post(`/api/print/jobs/${id}/${action}`); await loadJobs() } catch (e) {
            await alert({ title: 'No se pudo', message: (e as Error).message, variant: 'warning' })
        }
    }

    if (!data || !draft) {
        return <Page width="narrow"><PageHeader title="Impresión" /><LoadingState label="Cargando impresión…" /></Page>
    }

    const agent = data.agent
    const state = !agent ? 'none' : agent.connected ? 'on' : 'off'
    const queued = data.queue.pending + data.queue.printing
    const JOB_TONE: Record<Job['status'], BadgeTone> = { pending: 'neutral', printing: 'info', printed: 'success', failed: 'danger', cancelled: 'outline' }
    const jobTime = (j: Job) => new Date(j.printed_at ?? j.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
    const jobTitle = (j: Job) => `${j.title || (j.kind === 'test' ? 'Ticket de prueba' : 'Ticket')}${j.copies > 1 ? ` ×${j.copies}` : ''}`
    const jobButtons = (j: Job) => (
        <>
            {j.status === 'pending' && <Button size="sm" variant="plain" onClick={() => jobAction(j.id, 'cancel')}>Cancelar</Button>}
            {(j.status === 'printed' || j.status === 'failed' || j.status === 'cancelled') &&
                <Button size="sm" variant="plain" leadingIcon="printer" onClick={() => jobAction(j.id, 'reprint')}>Reimprimir</Button>}
        </>
    )

    return (
        <Page width="narrow">
            <PageHeader title="Impresión" subtitle="Los tickets salen solos en la impresora del negocio, aunque cobres desde el celular." />

            {/* ── Estado ── */}
            <Section title="Estado" id="estado">
                <Card>
                    <div className="print-status">
                        <StatusIndicator
                            tone={state === 'on' ? 'ok' : state === 'off' ? 'warn' : 'neutral'}
                            label={state === 'on' ? 'Impresora conectada' : state === 'off' ? 'Impresora desconectada' : 'Impresora sin configurar'}
                        />
                        <p className={s.muted}>
                            {state === 'on' && 'Todo listo: al cobrar, el ticket sale en la impresora.'}
                            {state === 'off' && 'La computadora de la impresora está apagada o sin internet. Los tickets esperan en cola y salen cuando se conecte.'}
                            {state === 'none' && 'Mientras no la configures, los tickets se imprimen desde el navegador.'}
                        </p>
                    </div>
                    {agent && (
                        <div style={{ marginTop: 'var(--space-4)' }}>
                            <KeyValue items={[
                                { label: 'Impresora', value: agent.printer_name || '—' },
                                { label: 'Conexión', value: agent.connected ? 'En línea · esperando tickets' : `Último contacto ${timeAgo(agent.last_seen_at)}` },
                                { label: 'Clave', value: <code className="ui-code">{agent.key_prefix}…</code> },
                                ...(agent.agent_version ? [{ label: 'Versión', value: agent.agent_version }] : []),
                                ...(queued > 0 ? [{ label: 'En cola', value: String(queued) }] : []),
                                ...(data.queue.failed > 0 ? [{ label: 'Fallidos (48 h)', value: <span style={{ color: 'var(--danger)' }}>{data.queue.failed}</span> }] : []),
                            ]} />
                        </div>
                    )}
                    {agent && olderThan(agent.agent_version, FAST_AGENT_VERSION) && (
                        <div style={{ marginTop: 'var(--space-4)' }}>
                            <InlineAlert tone="info" title="Hay una versión más rápida del programa de impresión">
                                Con la {FAST_AGENT_VERSION} el ticket sale casi al instante. Para actualizar, en la computadora de la impresora:
                                <ol className="print-update-steps">
                                    <li>Descarga el programa nuevo (botón abajo) y descomprímelo.</li>
                                    <li>Abre el <b>GastroOS-Impresion.exe</b> que ya tienes y elige <b>4</b> (lo detiene).</li>
                                    <li>Reemplaza ese archivo por el nuevo, en la misma carpeta.</li>
                                    <li>Ábrelo y elige <b>3</b>. Listo: la clave y la impresora se conservan.</li>
                                </ol>
                                <a href={DOWNLOAD_URL} download className="ui-link">Descargar versión {FAST_AGENT_VERSION}</a>
                            </InlineAlert>
                        </div>
                    )}
                    {canManage && agent && (
                        <div className="print-actions">
                            <Button variant="secondary" leadingIcon="printer" onClick={testPrint} loading={busy === 'test'}>Imprimir prueba</Button>
                            <Button variant="danger-tinted" size="sm" onClick={revokeKey} loading={busy === 'revoke'}>Desconectar</Button>
                        </div>
                    )}
                    {msg && !dirty && (
                        <div style={{ marginTop: 'var(--space-3)' }}>
                            <InlineAlert tone={msg.ok ? 'success' : 'warning'}>{msg.text}</InlineAlert>
                        </div>
                    )}
                </Card>
            </Section>

            {/* ── Instalación ── */}
            {canManage && (
                <Section
                    title={agent ? 'Otra computadora o clave nueva' : 'Conectar la impresora'}
                    description={agent ? undefined : 'Se hace una sola vez y toma unos 10 minutos.'}
                    id="instalacion"
                >
                    <Card>
                        <ol className={s.steps}>
                            <li>En la computadora <b>Windows 10 u 11</b> que tiene la impresora de tickets conectada por USB: descarga el programa y descomprímelo en una carpeta fija (por ejemplo <b>C:\GastroOS</b>).</li>
                            <li>Revisa que Windows vea la impresora: <b>Configuración → Bluetooth y dispositivos → Impresoras y escáneres</b>. Si no aparece, agrégala como <b>Generic / Text Only</b> en el puerto <b>USB001</b>.</li>
                            <li>Genera la clave aquí abajo y cópiala.</li>
                            <li>Abre <b>GastroOS-Impresion.exe</b>. Si Windows dice «Windows protegió su PC», toca <b>Más información → Ejecutar de todas formas</b>. Pega la clave, elige tu impresora por su número e imprime la prueba.</li>
                            <li>Listo: el programa arranca solo cada vez que se prende la computadora. Aquí arriba dirá <b>Impresora conectada</b>.</li>
                        </ol>
                        <div className="print-actions">
                            <a className={buttonClass({ variant: 'secondary' })} href={DOWNLOAD_URL} download>
                                <Icon name="download" size={18} /> Descargar programa (.zip)
                            </a>
                            <Button variant="primary" onClick={generateKey} loading={busy === 'key'} leadingIcon="lock">
                                {agent ? 'Generar clave nueva' : 'Generar clave'}
                            </Button>
                        </div>
                        {newKey && (
                            <div className={s.keyBox}>
                                <InlineAlert tone="warning" title="Cópiala ahora">No se vuelve a mostrar.</InlineAlert>
                                <p className={s.key}>{newKey}</p>
                                <div className="print-actions">
                                    <Button size="sm" variant="primary" leadingIcon={copied ? 'check' : 'copy'} onClick={() => navigator.clipboard?.writeText(newKey).then(() => setCopied(true), () => undefined)}>
                                        {copied ? 'Copiada' : 'Copiar clave'}
                                    </Button>
                                    <Button size="sm" variant="plain" onClick={() => setNewKey(null)}>Ya la copié</Button>
                                </div>
                            </div>
                        )}
                    </Card>
                </Section>
            )}

            {/* ── Cómo se ve el ticket ── */}
            <Section title="Diseño del ticket" description={canManage ? 'La vista previa se actualiza mientras escribes.' : 'Solo el propietario o un administrador puede cambiarlo.'} id="diseno">
                <Card>
                    <div className={s.grid}>
                        <fieldset className={`${s.fields} ui-form`} disabled={!canManage} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                            <FormField label="Nombre en el ticket" htmlFor="p-name" hint="Si lo dejas vacío, se usa el nombre del negocio.">
                                <Input id="p-name" maxLength={60} value={draft.business_name} onChange={e => set('business_name', e.target.value)} />
                            </FormField>
                            <FormField label="Segunda línea" htmlFor="p-tag" optional>
                                <Input id="p-tag" maxLength={60} placeholder="Ej. Hamburguesas al carbón" value={draft.tagline} onChange={e => set('tagline', e.target.value)} />
                            </FormField>
                            <FormField label="Dirección" htmlFor="p-addr" optional>
                                <Input id="p-addr" maxLength={120} value={draft.address} onChange={e => set('address', e.target.value)} />
                            </FormField>
                            <div className="ui-form-row">
                                <FormField label="Teléfono" htmlFor="p-phone" optional>
                                    <Input id="p-phone" type="tel" maxLength={30} value={draft.phone} onChange={e => set('phone', e.target.value)} />
                                </FormField>
                                <FormField label="Papel" htmlFor="p-paper">
                                    <Select id="p-paper" value={draft.paper_cols} onChange={e => set('paper_cols', Number(e.target.value) === 32 ? 32 : 48)}>
                                        <option value={48}>80 mm (el más común)</option>
                                        <option value={32}>58 mm</option>
                                    </Select>
                                </FormField>
                            </div>
                            <FormField label="Mensaje final" htmlFor="p-foot">
                                <Input id="p-foot" maxLength={120} value={draft.footer} onChange={e => set('footer', e.target.value)} />
                            </FormField>
                            <FormField label="Copias por ticket" htmlFor="p-copies">
                                <SegmentedControl<'1' | '2' | '3'>
                                    label="Copias por ticket"
                                    value={String(draft.copies) as '1' | '2' | '3'}
                                    onChange={(v) => set('copies', Number(v))}
                                    options={[{ value: '1', label: '1' }, { value: '2', label: '2' }, { value: '3', label: '3' }]}
                                />
                            </FormField>
                            <div className="ui-settings">
                                <div className="ui-settings__row">
                                    <span className="ui-setting__text">
                                        <label className="ui-setting__title" htmlFor="p-customer">Mostrar nombre y teléfono del cliente</label>
                                        <span className="ui-setting__desc">El teléfono sale enmascarado (961xxxxx05).</span>
                                    </span>
                                    <Switch id="p-customer" label="Mostrar nombre y teléfono del cliente" checked={draft.show_customer} disabled={!canManage} onChange={v => set('show_customer', v)} />
                                </div>
                                <div className="ui-settings__row">
                                    <span className="ui-setting__text">
                                        <label className="ui-setting__title" htmlFor="p-accents">Imprimir acentos (á é í ó ú ñ)</label>
                                        <span className="ui-setting__desc">Actívalo solo si en la prueba salen bien; si salen símbolos raros, déjalo apagado.</span>
                                    </span>
                                    <Switch id="p-accents" label="Imprimir acentos" checked={draft.accents} disabled={!canManage} onChange={v => set('accents', v)} />
                                </div>
                            </div>
                            {canManage && dirty && (
                                <div className="print-actions">
                                    <Button variant="primary" onClick={save} loading={busy === 'save'}>Guardar</Button>
                                    <Button variant="secondary" onClick={() => setDraft(data.settings)}>Descartar</Button>
                                </div>
                            )}
                            {msg && dirty && <InlineAlert tone={msg.ok ? 'success' : 'danger'}>{msg.text}</InlineAlert>}
                        </fieldset>
                        <div className={s.paper} aria-label="Vista previa del ticket"><pre>{preview}</pre></div>
                    </div>
                </Card>
            </Section>

            {/* ── Historial ── */}
            <Section title="Últimos tickets" id="historial">
                <DataTable<Job>
                    caption="Últimos tickets enviados a la impresora"
                    rows={jobs}
                    rowKey={(j) => j.id}
                    empty={<EmptyState compact icon="printer" title="Sin tickets todavía" description="Aquí verás cada ticket que se mande a la impresora." />}
                    columns={[
                        { key: 'title', header: 'Ticket', render: (j) => <strong>{jobTitle(j)}</strong> },
                        { key: 'status', header: 'Estado', render: (j) => (<><Badge tone={JOB_TONE[j.status]}>{STATUS_LABEL[j.status]}</Badge>{j.error && j.status !== 'printed' && <span className={s.errText}>{j.error}</span>}</>) },
                        { key: 'time', header: 'Hora', muted: true, render: (j) => <span className="tabular">{jobTime(j)}</span> },
                        { key: 'actions', header: <span className="sr-only">Acciones</span>, render: (j) => <span className="team-actions">{jobButtons(j)}</span> },
                    ]}
                    renderMobile={(j) => (
                        <ListRow
                            title={jobTitle(j)}
                            subtitle={`${STATUS_LABEL[j.status]} · ${jobTime(j)}${j.error && j.status !== 'printed' ? ` · ${j.error}` : ''}`}
                            trailing={jobButtons(j)}
                        />
                    )}
                />
            </Section>
        </Page>
    )
}
