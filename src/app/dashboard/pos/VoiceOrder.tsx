'use client'

// Pedido por voz: se dicta ("5 hamburguesas grandes, una sin cebolla, a domicilio en…, paga con 500,
// el número es…"), se interpreta contra el menú y se muestra una VISTA PREVIA editable. Nada se guarda
// hasta "Pasar a la orden": ahí se llena la orden del POS y se envía con el flujo normal.
//
// Voz: se GRABA el audio en el navegador (pide permiso de micrófono; funciona en Edge, Safari, Chrome,
// Android y iPhone/iPad con iOS 14.3+) y se transcribe en el servidor (/api/pos/voice → Whisper) con
// el menú del negocio como vocabulario. Sin MediaRecorder (Safari de iOS 12, iPad mini 2) se graba con
// Web Audio y se arma un WAV en el navegador (`wav-recorder.ts`). Si no hay micrófono, se escribe.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { InlineAlert } from '@/components/ui/Feedback'
import { FormField, Input, PhoneInput, Textarea, Select, SegmentedControl, QuantityControl } from '@/components/ui/Field'
import { parseVoiceOrder, type CatalogProduct, type VoiceDraft, type VoiceItem, type VoiceServiceType } from '@/lib/pos/voice-order'
import { canRecordPcm, createPcmRecorder, PCM_MAX_SECONDS, type PcmRecorder } from '@/lib/pos/wav-recorder'
import { formatPhone, normalizePhone } from '@/lib/whatsapp/phone'
import type { Product, Category } from '@/lib/types'

export interface VoiceOrderResult {
    items: { product: Product; quantity: number; notes?: string }[]
    serviceType: VoiceServiceType
    label: string
    phone: string
    address: string
    reference: string
    payWith: string
}

// API de voz del navegador (no viene en los tipos de TypeScript)
interface SpeechResultLike { isFinal: boolean; 0: { transcript: string } }
interface SpeechEventLike { resultIndex: number; results: { length: number;[i: number]: SpeechResultLike } }
interface SpeechRecognitionLike {
    lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number
    onresult: ((e: SpeechEventLike) => void) | null
    onerror: ((e: { error: string }) => void) | null
    onend: (() => void) | null
    start: () => void; stop: () => void; abort: () => void
}
type SpeechCtor = new () => SpeechRecognitionLike

function getSpeech(): SpeechCtor | null {
    if (typeof window === 'undefined') return null
    const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor }
    return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

const SERVICE_OPTIONS: { value: VoiceServiceType; label: string; icon: 'send' | 'bag' | 'bike' }[] = [
    { value: 'dine_in', label: 'Aquí', icon: 'send' },
    { value: 'takeaway', label: 'Llevar', icon: 'bag' },
    { value: 'delivery', label: 'Domicilio', icon: 'bike' },
]

const EXAMPLE = 'Cinco hamburguesas grandes, una sin cebolla y otra sin piña. A domicilio en calle Juárez 45, por la tienda. Paga con 500. El número es 961 872 0544.'

export function VoiceOrderModal({
    open,
    onClose,
    products,
    categories,
    defaultService,
    dineInEnabled = true,
    onApply,
}: {
    open: boolean
    onClose: () => void
    products: Product[]
    categories: Category[]
    defaultService: VoiceServiceType
    /** Negocios sin servicio «Aquí»: solo Llevar y Domicilio. */
    dineInEnabled?: boolean
    onApply: (r: VoiceOrderResult) => void
}) {
    const [step, setStep] = useState<'dictate' | 'review'>('dictate')
    const [finalText, setFinalText] = useState('')
    const [interim, setInterim] = useState('')
    const [listening, setListening] = useState(false)
    const [micError, setMicError] = useState<string | null>(null)
    const [draft, setDraft] = useState<VoiceDraft | null>(null)
    const [service, setService] = useState<VoiceServiceType>(defaultService)
    const recRef = useRef<SpeechRecognitionLike | null>(null)
    const wantRef = useRef(false)
    // Grabación (MediaRecorder) → transcripción en el servidor
    const mediaRef = useRef<{ rec: MediaRecorder; stream: MediaStream; chunks: Blob[]; timer: ReturnType<typeof setTimeout> | null } | null>(null)
    const [transcribing, setTranscribing] = useState(false)
    // Paso 2: la IA interpreta lo transcrito contra el menú (si falla, reglas locales)
    const [understanding, setUnderstanding] = useState(false)
    const busy = transcribing || understanding
    const [seconds, setSeconds] = useState(0)
    const pcmRef = useRef<{ rec: PcmRecorder; timer: ReturnType<typeof setTimeout> | null } | null>(null)
    const engine: 'record' | 'pcm' | 'speech' | 'none' = useMemo(() => {
        if (typeof window === 'undefined') return 'none'
        const canRecord = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') && typeof window.MediaRecorder !== 'undefined'
        if (canRecord) return 'record'
        if (canRecordPcm()) return 'pcm' // iPad con iOS 12: micrófono sí, MediaRecorder no
        return getSpeech() ? 'speech' : 'none'
    }, [])
    const recording = engine === 'record' || engine === 'pcm'
    const supported = engine !== 'none'

    const catalog: CatalogProduct[] = useMemo(() => {
        const cat = new Map(categories.map((c) => [c.id, c.name]))
        return products.filter((p) => p.active !== false).map((p) => ({
            id: p.id, name: p.name, price: Number(p.price), categoryName: p.category_id ? cat.get(p.category_id) ?? null : null,
        }))
    }, [products, categories])
    const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
    const grouped = useMemo(() => {
        const out: { name: string; items: Product[] }[] = []
        const byCat = new Map<string, Product[]>()
        for (const p of products) {
            if (p.active === false) continue
            const key = p.category_id || ''
            if (!byCat.has(key)) byCat.set(key, [])
            ;(byCat.get(key) as Product[]).push(p)
        }
        for (const c of categories) if (byCat.has(c.id)) out.push({ name: c.name, items: byCat.get(c.id) as Product[] })
        if (byCat.has('')) out.push({ name: 'Sin categoría', items: byCat.get('') as Product[] })
        return out
    }, [products, categories])

    // Reiniciar al abrir
    useEffect(() => {
        if (!open) return
        setStep('dictate'); setFinalText(''); setInterim(''); setDraft(null); setMicError(null); setService(defaultService)
        return () => {
            wantRef.current = false
            try { recRef.current?.abort() } catch { /* nada */ }
            releaseMic()
        }
    }, [open, defaultService])

    // Cronómetro mientras se graba
    useEffect(() => {
        if (!listening || !recording) return
        const started = Date.now()
        const t = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 250)
        return () => clearInterval(t)
    }, [listening, recording])

    /** Apaga el micrófono (el indicador rojo del navegador desaparece). */
    function releaseMic() {
        const pc = pcmRef.current
        if (pc) {
            if (pc.timer) clearTimeout(pc.timer)
            pc.rec.cancel()
            pcmRef.current = null
        }
        const m = mediaRef.current
        if (!m) return
        if (m.timer) clearTimeout(m.timer)
        m.stream.getTracks().forEach((t) => t.stop())
        mediaRef.current = null
    }

    const stopListening = () => {
        wantRef.current = false
        setListening(false)
        setInterim('')
        if (engine === 'record') {
            const m = mediaRef.current
            if (m && m.rec.state !== 'inactive') { try { m.rec.stop() } catch { releaseMic() } }
            return
        }
        if (engine === 'pcm') { finishPcm(); return }
        try { recRef.current?.stop() } catch { /* nada */ }
    }

    const MAX_SECONDS = 85

    function micErrorText(e: unknown): string {
        const name = (e as { name?: string })?.name || ''
        return name === 'NotAllowedError' || name === 'SecurityError'
            ? 'El navegador no dio permiso al micrófono. Toca el candado (o «aA» en Safari; en iPad: Ajustes → Safari → Micrófono) → Permitir, y vuelve a tocar el botón.'
            : name === 'NotFoundError' ? 'No se encontró un micrófono en este equipo.'
                : 'No se pudo usar el micrófono. Cierra otras apps que lo estén usando e inténtalo de nuevo.'
    }

    /** iPad con iOS 12: Web Audio → WAV. Se llama DIRECTO desde el toque (iOS lo exige). */
    function startPcm() {
        setMicError(null)
        let rec: PcmRecorder
        try { rec = createPcmRecorder() } catch { setMicError('Este navegador no puede usar el micrófono. Escribe el pedido.'); return }
        rec.start().then(() => {
            const timer = setTimeout(() => finishPcm(), PCM_MAX_SECONDS * 1000)
            pcmRef.current = { rec, timer }
            setSeconds(0)
            setListening(true)
        }).catch((e) => setMicError(micErrorText(e)))
    }

    function finishPcm() {
        const pc = pcmRef.current
        if (!pc) return
        if (pc.timer) clearTimeout(pc.timer)
        pcmRef.current = null
        setListening(false)
        const blob = pc.rec.stop()
        if (blob.size < 16000) { setMicError('No se escuchó nada. Toca el micrófono y habla cerca del equipo.'); return }
        void transcribe(blob, 'audio/wav')
    }

    async function startRecording() {
        setMicError(null)
        let stream: MediaStream
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
        } catch (e) {
            setMicError(micErrorText(e))
            return
        }
        const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
        const mime = types.find((t) => typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(t)) || ''
        let rec: MediaRecorder
        try {
            rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 })
        } catch {
            rec = new MediaRecorder(stream)
        }
        const chunks: Blob[] = []
        rec.ondataavailable = (ev) => { if (ev.data && ev.data.size > 0) chunks.push(ev.data) }
        rec.onstop = () => {
            const type = rec.mimeType || mime || 'audio/webm'
            releaseMic()
            setListening(false)
            const blob = new Blob(chunks, { type })
            if (blob.size < 1000) { setMicError('No se escuchó nada. Toca el micrófono y habla cerca del equipo.'); return }
            void transcribe(blob, type)
        }
        const timer = setTimeout(() => { if (rec.state !== 'inactive') rec.stop() }, MAX_SECONDS * 1000)
        mediaRef.current = { rec, stream, chunks, timer }
        setSeconds(0)
        rec.start(1000)
        setListening(true)
    }

    async function transcribe(blob: Blob, type: string) {
        setTranscribing(true)
        try {
            const ext = /wav/.test(type) ? 'wav' : /mp4/.test(type) ? 'm4a' : /ogg/.test(type) ? 'ogg' : 'webm'
            const fd = new FormData()
            fd.append('audio', blob, `dictado.${ext}`)
            const res = await fetch('/api/pos/voice', { method: 'POST', body: fd })
            const data = await res.json().catch(() => ({})) as { text?: string; error?: string }
            if (!res.ok || !data.text) { setMicError(data.error || 'No se pudo transcribir. Intenta de nuevo.'); return }
            const text = data.text.trim()
            const combined = finalText.trim() ? `${finalText.trim()} ${text}` : text
            setFinalText(combined)
            // Directo a la revisión: ahí se corrige lo que haga falta
            void interpretText(combined)
        } catch {
            setMicError('Sin conexión: no se pudo transcribir. Revisa el internet e inténtalo de nuevo.')
        } finally {
            setTranscribing(false)
        }
    }

    const startListening = () => {
        if (engine === 'record') { void startRecording(); return }
        if (engine === 'pcm') { startPcm(); return }
        const Ctor = getSpeech()
        if (!Ctor) return
        setMicError(null)
        const rec = new Ctor()
        rec.lang = 'es-MX'
        rec.continuous = true
        rec.interimResults = true
        rec.maxAlternatives = 1
        rec.onresult = (e) => {
            let fin = ''
            let tmp = ''
            for (let i = e.resultIndex; i < e.results.length; i++) {
                const r = e.results[i]
                if (r.isFinal) fin += r[0].transcript
                else tmp += r[0].transcript
            }
            if (fin) setFinalText((t) => (t ? `${t.trim()} ${fin.trim()}` : fin.trim()))
            setInterim(tmp)
        }
        rec.onerror = (e) => {
            if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
                setMicError('No hay permiso para usar el micrófono. Actívalo en el navegador o escribe el pedido.')
                wantRef.current = false
            } else if (e.error === 'network') {
                setMicError('Sin conexión para el dictado. Escribe el pedido o inténtalo de nuevo.')
                wantRef.current = false
            }
        }
        // Android corta tras un silencio: si se sigue escuchando, se reanuda solo.
        rec.onend = () => {
            setInterim('')
            if (wantRef.current) { try { rec.start() } catch { wantRef.current = false; setListening(false) } }
            else setListening(false)
        }
        recRef.current = rec
        wantRef.current = true
        try { rec.start(); setListening(true) } catch { setMicError('No se pudo iniciar el micrófono.'); wantRef.current = false }
    }

    const fullText = `${finalText}${interim ? ` ${interim}` : ''}`.trim()

    function showDraft(d: VoiceDraft) {
        setDraft(d)
        setService(d.serviceType === 'dine_in' && !dineInEnabled ? 'takeaway' : (d.serviceType || (d.address ? 'delivery' : defaultService)))
        setStep('review')
    }

    /** IA primero (entiende el habla natural); si no responde, el intérprete local. */
    async function interpretText(text: string) {
        setUnderstanding(true)
        try {
            const res = await fetch('/api/pos/voice/parse', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text }),
            })
            const data = await res.json().catch(() => ({})) as { draft?: VoiceDraft }
            if (res.ok && data.draft && Array.isArray(data.draft.items)) {
                // Solo productos que existen en el menú cargado en esta pantalla
                const known = new Set(products.map((p) => p.id))
                const items = data.draft.items
                    .map((it) => ({ ...it, alternatives: (it.alternatives || []).filter((id) => known.has(id)) }))
                    .filter((it) => (it.productId && known.has(it.productId)) || it.alternatives.length)
                showDraft({ ...data.draft, items })
                return
            }
        } catch { /* sin conexión: reglas locales */ } finally {
            setUnderstanding(false)
        }
        showDraft(parseVoiceOrder(text, catalog))
    }

    const interpret = () => {
        if (listening) stopListening()
        void interpretText(fullText)
    }

    const patch = (p: Partial<VoiceDraft>) => setDraft((d) => (d ? { ...d, ...p } : d))
    const patchItem = (i: number, p: Partial<VoiceItem>) =>
        setDraft((d) => (d ? { ...d, items: d.items.map((it, k) => (k === i ? { ...it, ...p } : it)) } : d))
    const removeItem = (i: number) => setDraft((d) => (d ? { ...d, items: d.items.filter((_, k) => k !== i) } : d))
    const addItem = () => setDraft((d) => (d ? { ...d, items: [...d.items, { productId: null, quantity: 1, notes: '', heard: '', alternatives: [] }] } : d))

    const phoneDigits = draft?.phone ? normalizePhone(draft.phone) : null
    const phoneInvalid = !!draft?.phone.trim() && !phoneDigits
    const missing = draft ? draft.items.some((i) => !i.productId) : true
    const total = draft ? draft.items.reduce((s, i) => s + (i.productId ? Number(byId.get(i.productId)?.price || 0) * i.quantity : 0), 0) : 0
    const canApply = !!draft && draft.items.length > 0 && !missing && !phoneInvalid

    const apply = () => {
        if (!draft || !canApply) return
        onApply({
            items: draft.items.map((i) => ({ product: byId.get(i.productId as string) as Product, quantity: i.quantity, notes: i.notes.trim() || undefined })),
            serviceType: service,
            label: draft.customerName || draft.table,
            phone: phoneDigits ? formatPhone(phoneDigits) : '',
            address: service === 'delivery' ? draft.address : '',
            reference: service === 'delivery' ? draft.reference : '',
            payWith: service === 'delivery' && draft.payWith ? String(draft.payWith) : '',
        })
    }

    return (
        <Modal
            open={open}
            onClose={() => { stopListening(); onClose() }}
            title={step === 'dictate' ? 'Dictar pedido' : 'Revisa el pedido'}
            description={step === 'dictate'
                ? 'Di los productos, cómo los quieren y, si aplica, dirección, con cuánto pagan y teléfono.'
                : 'Corrige lo que haga falta. Nada se guarda hasta pasarlo a la orden.'}
            size="lg"
            className="voice-modal"
            footer={step === 'dictate' ? (
                <>
                    <Button variant="secondary" size="lg" onClick={() => { stopListening(); onClose() }}>Cancelar</Button>
                    <Button variant="primary" size="lg" onClick={interpret} disabled={!fullText || listening || busy} loading={understanding}>Revisar pedido</Button>
                </>
            ) : (
                <>
                    <Button variant="secondary" size="lg" leadingIcon="mic" onClick={() => setStep('dictate')}>Volver a dictar</Button>
                    <Button variant="primary" size="lg" onClick={apply} disabled={!canApply}>
                        Pasar a la orden{total > 0 ? ` · $${total.toFixed(2)}` : ''}
                    </Button>
                </>
            )}
        >
            {step === 'dictate' ? (
                <div className="voice-dictate">
                    {supported ? (
                        <button
                            type="button"
                            className={`voice-mic ${listening ? 'is-on' : ''} ${busy ? 'is-busy' : ''}`}
                            onClick={listening ? stopListening : startListening}
                            disabled={busy}
                            aria-pressed={listening}
                            aria-label={listening ? 'Terminar y revisar' : 'Empezar a dictar'}
                        >
                            {busy ? <span className="ui-spinner ui-spinner--lg" aria-hidden="true" /> : <Icon name={listening ? 'stop' : 'mic'} size={32} />}
                        </button>
                    ) : (
                        <InlineAlert tone="info">
                            Este navegador no puede grabar audio (por ejemplo, un iPad con iOS 12). Escribe el pedido en el cuadro y toca «Revisar pedido».
                        </InlineAlert>
                    )}
                    {supported && (
                        <p className="voice-status" aria-live="polite">
                            {transcribing ? 'Convirtiendo a texto…' : understanding ? 'Entendiendo el pedido…'
                                : listening ? (recording ? `Grabando ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} · toca para terminar` : 'Escuchando… toca para terminar')
                                    : finalText ? 'Toca el micrófono para seguir dictando' : 'Toca el micrófono, di el pedido y vuelve a tocarlo al terminar'}
                        </p>
                    )}
                    {micError && <InlineAlert tone="warning">{micError}</InlineAlert>}
                    <FormField label="Lo que se dictó" htmlFor="voice-text" hint={!fullText ? `Ejemplo: “${EXAMPLE}”` : 'Puedes corregir el texto antes de revisarlo.'}>
                        <Textarea
                            id="voice-text"
                            rows={5}
                            value={fullText}
                            onChange={(e) => { setFinalText(e.target.value); setInterim('') }}
                            placeholder="Aquí aparece lo que dices…"
                        />
                    </FormField>
                </div>
            ) : draft && (
                <div className="voice-review">
                    {draft.unrecognized.length > 0 && (
                        <InlineAlert tone="warning" title="No se encontró en el menú">
                            {draft.unrecognized.map((u) => `“${u}”`).join(', ')}. Agrégalo abajo si hace falta.
                        </InlineAlert>
                    )}

                    <div className="voice-items">
                        {draft.items.length === 0 && <p className="voice-empty">No se reconocieron productos. Agrégalos abajo o vuelve a dictar.</p>}
                        {draft.items.map((it, i) => {
                            const options = it.alternatives.length ? it.alternatives : null
                            return (
                                <div key={i} className={`voice-item ${!it.productId ? 'needs-choice' : ''}`}>
                                    <div className="voice-item__main">
                                        <Select
                                            aria-label={`Producto ${i + 1}`}
                                            value={it.productId || ''}
                                            invalid={!it.productId}
                                            onChange={(e) => patchItem(i, { productId: e.target.value || null })}
                                        >
                                            <option value="">{options ? '¿Cuál? Elige…' : 'Elige un producto…'}</option>
                                            {options && (
                                                <optgroup label="Lo que se dijo">
                                                    {options.map((id) => <option key={`a-${id}`} value={id}>{byId.get(id)?.name}</option>)}
                                                </optgroup>
                                            )}
                                            {grouped.map((g) => (
                                                <optgroup key={g.name} label={g.name}>
                                                    {g.items.map((p) => <option key={p.id} value={p.id}>{p.name} · ${Number(p.price).toFixed(2)}</option>)}
                                                </optgroup>
                                            ))}
                                        </Select>
                                        <QuantityControl
                                            value={it.quantity}
                                            min={0}
                                            onDecrement={() => (it.quantity <= 1 ? removeItem(i) : patchItem(i, { quantity: it.quantity - 1 }))}
                                            onIncrement={() => patchItem(i, { quantity: it.quantity + 1 })}
                                        />
                                    </div>
                                    <Input
                                        aria-label={`Notas del producto ${i + 1}`}
                                        placeholder="Notas: sin cebolla, con todo…"
                                        value={it.notes}
                                        onChange={(e) => patchItem(i, { notes: e.target.value })}
                                    />
                                    {it.heard && <span className="voice-item__heard">Se escuchó: “{it.heard}”</span>}
                                </div>
                            )
                        })}
                        <Button variant="tinted" leadingIcon="plus" onClick={addItem}>Agregar producto</Button>
                    </div>

                    <SegmentedControl value={service} onChange={setService} options={dineInEnabled ? SERVICE_OPTIONS : SERVICE_OPTIONS.filter((o) => o.value !== 'dine_in')} label="Tipo de servicio" />

                    <div className="voice-fields">
                        <FormField label={service === 'dine_in' ? 'Mesa o nombre' : 'Nombre'} htmlFor="voice-name" optional>
                            <Input id="voice-name" value={draft.customerName || draft.table} autoComplete="off"
                                onChange={(e) => patch({ customerName: e.target.value, table: '' })} />
                        </FormField>
                        <FormField label="WhatsApp" htmlFor="voice-phone" optional error={phoneInvalid ? 'Deben ser 10 dígitos' : undefined}>
                            <PhoneInput id="voice-phone" value={draft.phone} autoComplete="off" invalid={phoneInvalid}
                                onChange={(v) => patch({ phone: v })} />
                        </FormField>
                        {service === 'delivery' && (
                            <>
                                <FormField label="Dirección" htmlFor="voice-address" className="voice-wide">
                                    <Input id="voice-address" value={draft.address} autoComplete="off" onChange={(e) => patch({ address: e.target.value })} />
                                </FormField>
                                <FormField label="Referencia" htmlFor="voice-ref" optional className="voice-wide">
                                    <Input id="voice-ref" value={draft.reference} autoComplete="off" onChange={(e) => patch({ reference: e.target.value })} />
                                </FormField>
                                <FormField label="Paga con $" htmlFor="voice-pay" optional
                                    hint={draft.payWith && total ? (draft.payWith >= total ? `Cambio: $${(draft.payWith - total).toFixed(2)}` : `Faltan: $${(total - draft.payWith).toFixed(2)}`) : 'Para llevar cambio'}>
                                    <Input id="voice-pay" inputMode="decimal" value={draft.payWith ?? ''} autoComplete="off"
                                        onChange={(e) => { const n = Number(e.target.value.replace(/[$,\s]/g, '')); patch({ payWith: e.target.value.trim() && Number.isFinite(n) ? n : null }) }} />
                                </FormField>
                            </>
                        )}
                    </div>
                    {missing && <InlineAlert tone="warning">Elige el producto en las líneas marcadas para continuar.</InlineAlert>}
                </div>
            )}
        </Modal>
    )
}
