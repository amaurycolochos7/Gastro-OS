'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import type { PrintSettings } from '@/lib/print/ticket'
import s from './printing.module.css'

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
        return <div className="team-page"><div className="card"><p className="text-muted">Cargando…</p></div></div>
    }

    const agent = data.agent
    const state = !agent ? 'none' : agent.connected ? 'on' : 'off'

    return (
        <div className="team-page">
            <div className="page-header">
                <div>
                    <Link href="/dashboard" className="back-link">← Volver</Link>
                    <h1>Impresión</h1>
                    <p className="text-muted">Los tickets salen solos en la impresora del negocio, aunque cobres desde el celular.</p>
                </div>
            </div>

            {/* ── Estado ── */}
            <div className="card">
                <div className={s.status}>
                    <span className={`${s.dot} ${state === 'on' ? s.dotOn : state === 'off' ? s.dotOff : s.dotNone}`} aria-hidden />
                    <div>
                        <p className={s.headline}>
                            {state === 'on' ? 'Impresora conectada' : state === 'off' ? 'Impresora desconectada' : 'Impresora sin configurar'}
                        </p>
                        <p className={s.muted}>
                            {state === 'on' && 'Todo listo: al cobrar, el ticket sale en la impresora.'}
                            {state === 'off' && 'La computadora de la impresora está apagada o sin internet. Los tickets esperan en cola y salen cuando se conecte.'}
                            {state === 'none' && 'Mientras no la configures, los tickets se imprimen desde el navegador (como hasta ahora).'}
                        </p>
                    </div>
                </div>
                {agent && (
                    <div className={s.facts}>
                        <span>Impresora: <b>{agent.printer_name || '—'}</b></span>
                        <span>Último contacto: <b>{timeAgo(agent.last_seen_at)}</b></span>
                        <span>Clave: <b>{agent.key_prefix}…</b></span>
                        {agent.agent_version && <span>Versión: <b>{agent.agent_version}</b></span>}
                        {(data.queue.pending + data.queue.printing) > 0 && <span>En cola: <b>{data.queue.pending + data.queue.printing}</b></span>}
                        {data.queue.failed > 0 && <span style={{ color: 'var(--color-danger)' }}>Fallidos (48 h): <b>{data.queue.failed}</b></span>}
                    </div>
                )}
                {canManage && agent && (
                    <div className={s.row}>
                        <button className="btn btn-secondary" onClick={testPrint} disabled={busy === 'test'}>
                            {busy === 'test' ? 'Enviando…' : 'Imprimir prueba'}
                        </button>
                        <button className="btn btn-danger btn-sm" onClick={revokeKey} disabled={busy === 'revoke'}>Desconectar</button>
                    </div>
                )}
                {msg && !dirty && <p className={msg.ok ? s.muted : s.error}>{msg.text}</p>}
            </div>

            {/* ── Instalación ── */}
            {canManage && (
                <div className="card" style={{ marginTop: 'var(--spacing-lg)' }}>
                    <p className={s.headline}>{agent ? 'Instalar en otra computadora o cambiar la clave' : 'Conectar la impresora (una sola vez, ~10 min)'}</p>
                    <ol className={s.steps}>
                        <li>En la computadora <b>Windows 10 u 11</b> que tiene la impresora de tickets conectada por USB: descarga el programa y descomprímelo en una carpeta fija (por ejemplo <b>C:\GastroOS</b>).</li>
                        <li>Revisa que Windows vea la impresora: <b>Configuración → Bluetooth y dispositivos → Impresoras y escáneres</b>. Si no aparece, agrégala como <b>Generic / Text Only</b> en el puerto <b>USB001</b>.</li>
                        <li>Genera la clave aquí abajo y cópiala.</li>
                        <li>Abre <b>GastroOS-Impresion.exe</b>. Si Windows dice «Windows protegió su PC», toca <b>Más información → Ejecutar de todas formas</b>. Pega la clave, elige tu impresora por su número e imprime la prueba.</li>
                        <li>Listo: el programa arranca solo cada vez que se prende la computadora. Aquí arriba dirá <b>Impresora conectada</b>.</li>
                    </ol>
                    <div className={s.row}>
                        <a className="btn btn-secondary" href={DOWNLOAD_URL} download>Descargar programa (.zip)</a>
                        <button className="btn btn-primary" onClick={generateKey} disabled={busy === 'key'}>
                            {busy === 'key' ? 'Generando…' : agent ? 'Generar clave nueva' : 'Generar clave'}
                        </button>
                    </div>
                    {newKey && (
                        <div className={s.keyBox}>
                            <p className={s.small}>Tu clave. <b>Cópiala ahora: no se vuelve a mostrar.</b></p>
                            <p className={s.key}>{newKey}</p>
                            <div className={s.row} style={{ marginTop: 'var(--spacing-sm)' }}>
                                <button className="btn btn-primary btn-sm" onClick={() => navigator.clipboard?.writeText(newKey).then(() => setCopied(true), () => undefined)}>
                                    {copied ? '¡Copiada!' : 'Copiar clave'}
                                </button>
                                <button className={s.linkBtn} onClick={() => setNewKey(null)}>Ya la copié</button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* ── Cómo se ve el ticket ── */}
            <div className="card" style={{ marginTop: 'var(--spacing-lg)' }}>
                <p className={s.headline}>Cómo se ve el ticket</p>
                <div className={s.grid}>
                    <fieldset className={s.fields} disabled={!canManage} style={{ border: 0, padding: 0, margin: 0 }}>
                        <div className="form-group">
                            <label className="form-label" htmlFor="p-name">Nombre en el ticket</label>
                            <input id="p-name" className="form-input" maxLength={60} placeholder="Si lo dejas vacío, se usa el nombre del negocio"
                                value={draft.business_name} onChange={e => set('business_name', e.target.value)} />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="p-tag">Segunda línea (opcional)</label>
                            <input id="p-tag" className="form-input" maxLength={60} placeholder="Ej. Hamburguesas al carbón"
                                value={draft.tagline} onChange={e => set('tagline', e.target.value)} />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="p-addr">Dirección (opcional)</label>
                            <input id="p-addr" className="form-input" maxLength={120}
                                value={draft.address} onChange={e => set('address', e.target.value)} />
                        </div>
                        <div className={s.two}>
                            <div className="form-group">
                                <label className="form-label" htmlFor="p-phone">Teléfono (opcional)</label>
                                <input id="p-phone" className="form-input" maxLength={30}
                                    value={draft.phone} onChange={e => set('phone', e.target.value)} />
                            </div>
                            <div className="form-group">
                                <label className="form-label" htmlFor="p-paper">Papel</label>
                                <select id="p-paper" className="form-input" value={draft.paper_cols}
                                    onChange={e => set('paper_cols', Number(e.target.value) === 32 ? 32 : 48)}>
                                    <option value={48}>80 mm (el más común)</option>
                                    <option value={32}>58 mm</option>
                                </select>
                            </div>
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="p-foot">Mensaje final</label>
                            <input id="p-foot" className="form-input" maxLength={120}
                                value={draft.footer} onChange={e => set('footer', e.target.value)} />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="p-copies">Copias por ticket</label>
                            <select id="p-copies" className="form-input" style={{ maxWidth: 120 }} value={draft.copies}
                                onChange={e => set('copies', Number(e.target.value))}>
                                <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
                            </select>
                        </div>
                        <label className={s.check}>
                            <input type="checkbox" checked={draft.auto_print} onChange={e => set('auto_print', e.target.checked)} />
                            <span>Imprimir solo al cobrar<small>El ticket sale en cuanto se registra el pago, sin tocar «Imprimir».</small></span>
                        </label>
                        <label className={s.check}>
                            <input type="checkbox" checked={draft.show_customer} onChange={e => set('show_customer', e.target.checked)} />
                            <span>Mostrar nombre y teléfono del cliente<small>El teléfono sale enmascarado (961xxxxx05).</small></span>
                        </label>
                        <label className={s.check}>
                            <input type="checkbox" checked={draft.accents} onChange={e => set('accents', e.target.checked)} />
                            <span>Imprimir acentos (á é í ó ú ñ)<small>Actívalo solo si en la prueba salen bien; si salen símbolos raros, déjalo apagado.</small></span>
                        </label>
                        {canManage && dirty && (
                            <div className={s.row}>
                                <button className="btn btn-primary" onClick={save} disabled={busy === 'save'}>{busy === 'save' ? 'Guardando…' : 'Guardar'}</button>
                                <button className="btn btn-secondary" onClick={() => setDraft(data.settings)}>Descartar</button>
                            </div>
                        )}
                        {msg && dirty && <p className={msg.ok ? s.muted : s.error}>{msg.text}</p>}
                    </fieldset>
                    <div className={s.paper} aria-label="Vista previa del ticket"><pre>{preview}</pre></div>
                </div>
            </div>

            {/* ── Historial ── */}
            <div className="card" style={{ marginTop: 'var(--spacing-lg)' }}>
                <p className={s.headline}>Últimos tickets</p>
                {jobs.length === 0 ? (
                    <p className={s.muted}>Aquí verás cada ticket que se mande a la impresora.</p>
                ) : (
                    <div className={s.tableWrap}>
                        <table className={s.table}>
                            <thead><tr><th>Ticket</th><th>Estado</th><th>Hora</th><th /></tr></thead>
                            <tbody>
                                {jobs.map(j => (
                                    <tr key={j.id}>
                                        <td>{j.title || (j.kind === 'test' ? 'Ticket de prueba' : 'Ticket')}{j.copies > 1 && ` ×${j.copies}`}</td>
                                        <td>
                                            <span className={`${s.pill} ${s[`pill_${j.status}`]}`}>{STATUS_LABEL[j.status]}</span>
                                            {j.error && j.status !== 'printed' && <span className={s.errText}>{j.error}</span>}
                                        </td>
                                        <td>{new Date(j.printed_at ?? j.created_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</td>
                                        <td style={{ whiteSpace: 'nowrap' }}>
                                            {j.status === 'pending' && <button className={s.linkBtn} onClick={() => jobAction(j.id, 'cancel')}>Cancelar</button>}
                                            {(j.status === 'printed' || j.status === 'failed' || j.status === 'cancelled') &&
                                                <button className={s.linkBtn} onClick={() => jobAction(j.id, 'reprint')}>Reimprimir</button>}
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
