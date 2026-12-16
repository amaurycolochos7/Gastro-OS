'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { CashRegister, CashRegisterSummary } from '@/lib/types'
import { Modal } from '@/components/ui/Overlay'
import { Button, ButtonLink } from '@/components/ui/Button'
import { CurrencyInput, FormField, Textarea } from '@/components/ui/Field'
import { EmptyState, InlineAlert, LoadingState, Steps } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { KeyValue } from '@/components/ui/Data'
import { useToast } from '@/components/ui/Toast'
import { useDialog } from '@/lib/context/DialogContext'
import { copyText } from '@/lib/clipboard'
import { buildShiftReport, computeBalance, computeCardFee, itemNet, mergeShiftExtras, money, type ShiftExtras } from '@/lib/cash/report'
import { StaffMealModal } from './StaffMealModal'
import { ShiftPending } from './ShiftPending'
import { isOnline } from '@/lib/offline/net'
import { pendingOps, syncAll } from '@/lib/offline/outbox'
import { buildLocalSummary, queueClose, saveSummarySnapshot } from '@/lib/offline/cash-local'

type ReportInfo = { recipients: string[]; chats: string[]; whatsapp: 'connected' | 'disconnected' | 'off' }
type SendResult = { to: string; ok: boolean; error?: string }

export type ShiftClosed = {
    summary: CashRegisterSummary
    counted: number
    difference: number
    notes: string
    reportSent: SendResult[] | null
    /** El corte quedó en este dispositivo y se sube (con su reporte) al volver el internet. */
    queued?: boolean
}

const STEPS = ['Ventas', 'Cuadre', 'Reporte']
const num = (s: string) => { const n = parseFloat(s); return Number.isFinite(n) && n >= 0 ? n : 0 }

/**
 * Cierre de turno en tres pasos pensados para el cajero:
 *  1. Ventas: lo vendido (por categoría y producto) y el consumo del personal.
 *  2. Cuadre: sueldo retirado + efectivo contado → te dice si cuadra, y cuánto entregar.
 *  3. Reporte: se manda por WhatsApp a quien el dueño configuró y se finaliza el turno.
 */
export function CloseShiftWizard({ open, onClose, register, businessId, businessName, cashierName, userId, isOwner, config, onClosed }: {
    open: boolean
    onClose: () => void
    register: CashRegister
    businessId: string
    businessName: string
    cashierName: string
    userId: string
    isOwner: boolean
    config: { defaultKeepFloat: number; differenceThreshold: number; cardFeePercent: number; cardFeeVatPercent: number }
    onClosed: (r: ShiftClosed) => void
}) {
    const supabase = useMemo(() => createClient(), [])
    const toast = useToast()
    const { confirm } = useDialog()

    const [step, setStep] = useState(1)
    const [summary, setSummary] = useState<CashRegisterSummary | null>(null)
    const [loadFailed, setLoadFailed] = useState(false)
    const [counted, setCounted] = useState('')
    const [payroll, setPayroll] = useState('')
    const [keepFloat, setKeepFloat] = useState('')
    const [notes, setNotes] = useState('')
    const [info, setInfo] = useState<ReportInfo | null>(null)
    const [sending, setSending] = useState(false)
    const [sent, setSent] = useState<{ sig: string; results: SendResult[] } | null>(null)
    const [showReport, setShowReport] = useState(false)
    const [infoFailed, setInfoFailed] = useState(false)
    const [manualSig, setManualSig] = useState<string | null>(null)
    const [closing, setClosing] = useState(false)
    const [mealOpen, setMealOpen] = useState(false)
    const [closeError, setCloseError] = useState<string | null>(null)
    // Sin internet (o con ventas por subir): el resumen lo calcula el dispositivo y el corte se manda a la cola.
    const [queueMode, setQueueMode] = useState(false)
    const [localInfo, setLocalInfo] = useState<{ estimated: boolean; snapshotAt: number | null } | null>(null)
    const [failedSales, setFailedSales] = useState(0)
    const resultRef = useRef<HTMLDivElement>(null)
    // El turno puede recargarse en segundo plano (al subir cosas): el asistente no debe reiniciarse por eso.
    const registerRef = useRef(register)
    useEffect(() => { registerRef.current = register }, [register])

    /** Devuelve true si el corte irá a la cola (sin internet o con cambios por subir). */
    const loadSummary = useCallback(async (): Promise<boolean> => {
        setLoadFailed(false); setLocalInfo(null)
        // Con internet, primero se suben las ventas hechas sin conexión: el corte oficial cuenta lo que ya está en el servidor.
        const r = await syncAll(businessId, 20_000)
        setFailedSales(r.failed)
        if (isOnline() && r.pending === 0 && r.failed === 0) {
            const { data, error } = await supabase.rpc('get_cash_register_summary', { p_cash_register_id: register.id })
            if (!error && data) {
                // Extras vendidos con su importe (opcional: si falla, el resumen se muestra igual).
                const { data: ex } = await supabase.rpc('get_shift_extras', { p_cash_register_id: register.id })
                const full = mergeShiftExtras(data as CashRegisterSummary, ex as ShiftExtras | null)
                setSummary(full); setQueueMode(false); void saveSummarySnapshot(data as CashRegisterSummary); return false
            }
        }
        const local = await buildLocalSummary(businessId, userId, registerRef.current, await pendingOps(businessId))
        setSummary(local.summary); setLocalInfo({ estimated: local.estimated, snapshotAt: local.snapshotAt }); setQueueMode(true)
        return true
    }, [supabase, register.id, businessId, userId])

    const loadInfo = useCallback(async () => {
        try {
            const res = await fetch('/api/cash/report', { cache: 'no-store' })
            if (res.ok) { setInfo(await res.json()); setInfoFailed(false) } else setInfoFailed(true)
        } catch { setInfoFailed(true) /* sin conexión: queda el envío manual */ }
    }, [])

    useEffect(() => {
        if (!open) return
        /* eslint-disable react-hooks/set-state-in-effect -- reinicia el asistente al abrirlo */
        setStep(1); setSummary(null); setCounted(''); setPayroll(''); setNotes('')
        setKeepFloat(String(config.defaultKeepFloat)); setSent(null); setShowReport(false); setCloseError(null)
        setInfoFailed(false); setManualSig(null)
        /* eslint-enable react-hooks/set-state-in-effect */
        void loadSummary().then((q) => { if (q) setInfoFailed(true); else void loadInfo() })
    }, [open, loadSummary, loadInfo, config.defaultKeepFloat])

    const input = { countedCash: num(counted), payroll: num(payroll), keepFloat: num(keepFloat) }
    const balance = summary ? computeBalance(summary, input) : null
    const hasCritical = !!summary?.warnings.some(w => w.severity === 'critical')
    const needsNotes = !!balance && (Math.abs(balance.difference) > config.differenceThreshold || hasCritical)
    const sig = `${counted}|${payroll}|${keepFloat}|${notes.trim()}`
    const autoFresh = !!sent && sent.sig === sig && sent.results.some(r => r.ok)
    const manualFresh = manualSig === sig
    const reportFresh = autoFresh || manualFresh
    const hasRecipients = (info?.recipients.length ?? 0) > 0
    // La base lo rechaza: no se puede retirar ni dejar más efectivo del que hay.
    const payrollTooBig = !!balance && balance.expected < -0.005
    const keepTooBig = !!balance && counted !== '' && num(keepFloat) - num(counted) > 0.005
    // Si el envío automático no está disponible o falló, el cajero lo manda él mismo desde su WhatsApp.
    const autoFailed = !!sent && !sent.results.some(r => r.ok)
    const showManual = infoFailed || (info !== null && (!hasRecipients || info.whatsapp !== 'connected' || autoFailed))

    const reportText = useMemo(() => summary ? buildShiftReport({
        businessName, cashierName,
        openedAt: register.opened_at, closedAt: new Date().toISOString(),
        summary, close: { countedCash: num(counted), payroll: num(payroll), keepFloat: num(keepFloat) }, notes,
        cardFee: { percent: config.cardFeePercent, vatPercent: config.cardFeeVatPercent },
    }) : '', [summary, businessName, cashierName, register.opened_at, counted, payroll, keepFloat, notes, config.cardFeePercent, config.cardFeeVatPercent])

    const sendReport = async () => {
        if (sending || !summary) return
        setSending(true)
        try {
            // Tope de espera: sin él, un WhatsApp que no responde dejaba el botón girando para siempre.
            const ctrl = new AbortController()
            const timer = setTimeout(() => ctrl.abort(), 58_000)
            let res: Response
            try {
                res = await fetch('/api/cash/report', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ registerId: register.id, countedCash: input.countedCash, payroll: input.payroll, keepFloat: input.keepFloat, notes }),
                    signal: ctrl.signal,
                })
            } finally {
                clearTimeout(timer)
            }
            const data = await res.json().catch(() => ({}))
            const results: SendResult[] = data.results || []
            setSent({ sig, results })
            if (data.ok) toast.success('Reporte enviado por WhatsApp')
            else toast.error(data.error || 'No se pudo enviar el reporte.')
            if (data.code === 'no_recipients') loadInfo()
        } catch {
            // Sin respuesta o sin conexión: se ofrece el envío manual (copiar / abrir WhatsApp).
            setSent({ sig, results: [{ to: '', ok: false, error: 'Sin respuesta de WhatsApp.' }] })
            toast.error('WhatsApp no respondió. Envía el reporte con los botones de abajo; puede que el automático llegue después.')
        }
        setSending(false)
    }

    const copyReport = async () => {
        if (await copyText(reportText)) {
            setManualSig(sig)
            toast.success('Mensaje copiado. Pégalo en WhatsApp.')
        } else {
            toast.error('No se pudo copiar. Abre WhatsApp con el otro botón.')
        }
    }
    const chatLink = (chat?: string) => `https://wa.me/${chat || ''}?text=${encodeURIComponent(reportText)}`

    const finalize = async () => {
        if (closing || !summary || !balance) return
        setCloseError(null)
        if (needsNotes && !notes.trim()) {
            setStep(2)
            setCloseError('Explica la diferencia en las notas antes de cerrar el turno.')
            return
        }
        if (payrollTooBig || keepTooBig) {
            setStep(2)
            setCloseError(payrollTooBig ? 'El sueldo es mayor que el efectivo que hay en caja.' : 'No puedes dejar más fondo que el efectivo contado.')
            return
        }
        if (queueMode) {
            if (failedSales > 0) { setCloseError('Hay ventas que no se pudieron subir. Revísalas en el Punto de venta antes de cerrar el turno.'); return }
            setClosing(true)
            const online = isOnline()
            await queueClose(businessId, {
                registerId: register.id, countedCash: input.countedCash, keepFloat: input.keepFloat, payroll: input.payroll,
                // Con una nota siempre, el servidor acepta el corte aunque su cálculo oficial difiera del estimado.
                notes: notes.trim() || (online ? 'Corte con ventas pendientes de subir.' : 'Corte hecho sin internet.'),
                sendReport: true,
            })
            setClosing(false)
            onClosed({
                summary: { ...summary, counted_cash: input.countedCash, difference: balance.difference, keep_float_amount: input.keepFloat, withdrawn_cash: balance.deliver },
                counted: input.countedCash, difference: balance.difference, notes: notes.trim(), reportSent: null, queued: true,
            })
            return
        }
        if (hasRecipients && !reportFresh) {
            const ok = await confirm({
                title: sent ? 'El reporte cambió' : 'Todavía no envías el reporte',
                message: sent
                    ? 'Cambiaste datos después de enviarlo. ¿Cerrar el turno sin volver a enviarlo?'
                    : 'El dueño no recibirá el resumen de este turno. ¿Cerrar el turno de todos modos?',
                confirmText: 'Cerrar sin enviar',
                variant: 'danger',
            })
            if (!ok) return
        }
        setClosing(true)
        const { data, error } = await supabase.rpc('close_cash_register', {
            p_cash_register_id: register.id,
            p_counted_cash: input.countedCash,
            p_keep_float_amount: input.keepFloat,
            p_closing_notes: notes.trim() || null,
            p_payroll_amount: input.payroll,
        })
        setClosing(false)
        if (error || !data) {
            const raw = error?.message || ''
            setCloseError(
                /notes are mandatory/i.test(raw) ? 'Explica la diferencia en las notas antes de cerrar el turno.'
                    : /Solo quien abri/i.test(raw) ? 'Este turno lo abrió otra persona; solo ella o un administrador puede cerrarlo.'
                        : /already closed/i.test(raw) ? 'Este turno ya estaba cerrado. Recarga la pantalla.'
                            : 'No se pudo cerrar el turno. Revisa tu conexión e intenta de nuevo.'
            )
            return
        }
        const closed = data as CashRegisterSummary
        onClosed({
            summary: closed,
            counted: input.countedCash,
            difference: closed.difference ?? balance.difference,
            notes: notes.trim(),
            reportSent: autoFresh ? sent!.results : null,
        })
    }

    const salesTotal = summary ? (summary.sales_total ?? Object.values(summary.totals.sales_by_method).reduce((a, v) => a + (v || 0), 0)) : 0
    const m = summary?.totals.sales_by_method || {}
    const cardFee = computeCardFee(m.card || 0, { percent: config.cardFeePercent, vatPercent: config.cardFeeVatPercent })
    const groups = summary?.products || []
    const staff = summary?.staff_meals

    const diffTone = !balance ? 'neutral'
        : Math.abs(balance.difference) < 0.005 ? 'ok'
            : Math.abs(balance.difference) <= config.differenceThreshold ? 'warn' : 'bad'
    const diffText = !balance ? ''
        : Math.abs(balance.difference) < 0.005 ? 'Cuadra perfecto'
            : balance.difference < 0 ? `Faltan ${money(-balance.difference)}` : `Sobran ${money(balance.difference)}`

    // Al contar el efectivo, el resultado (cuadra / faltan / sobran) queda a la vista aunque la pantalla sea chica.
    useEffect(() => {
        if (step === 2 && counted !== '') resultRef.current?.scrollIntoView(false)
    }, [step, counted, diffText])

    const footer = step === 1 ? (
        <>
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button variant="primary" onClick={() => setStep(2)} disabled={!summary}>Continuar al cuadre</Button>
        </>
    ) : step === 2 ? (
        <>
            <Button variant="secondary" onClick={() => setStep(1)}>Atrás</Button>
            <Button variant="primary" onClick={() => setStep(3)} disabled={!summary || counted === '' || payrollTooBig || keepTooBig || (needsNotes && !notes.trim())}>Continuar</Button>
        </>
    ) : (
        <>
            <Button variant="secondary" onClick={() => setStep(2)} disabled={closing}>Atrás</Button>
            <Button variant="danger" onClick={finalize} loading={closing}>Finalizar turno</Button>
        </>
    )

    return (
        <>
            <Modal
                open={open}
                onClose={onClose}
                dismissable={!closing}
                size="lg"
                title="Cerrar turno"
                description={`${cashierName ? cashierName + ' · ' : ''}desde las ${new Date(register.opened_at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false })}`}
                footer={footer}
            >
                <div className="shift-wizard">
                    <Steps steps={STEPS} current={step} />

                    {!summary ? (
                        loadFailed
                            ? <EmptyState compact icon="alertCircle" title="No se pudo cargar el turno" description="Revisa tu conexión." actions={<Button variant="secondary" onClick={loadSummary}>Reintentar</Button>} />
                            : <LoadingState label="Calculando tu turno…" />
                    ) : (
                        <>
                            {closeError && <InlineAlert tone="danger">{closeError}</InlineAlert>}
                            {queueMode && localInfo && (
                                <InlineAlert tone="warning" title={localInfo.estimated ? 'Cálculo hecho en este dispositivo' : 'Turno abierto sin internet'}>
                                    {localInfo.estimated
                                        ? `Estos números se calcularon con lo que tiene guardado el dispositivo${localInfo.snapshotAt ? ` (última actualización ${new Date(localInfo.snapshotAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false })})` : ''} más lo hecho sin internet. `
                                        : 'Todo lo de este turno está en este dispositivo, así que el cálculo es exacto. '}
                                    El corte oficial se confirma en el servidor al subir las ventas; el reporte al dueño sale solo cuando haya internet.
                                </InlineAlert>
                            )}

                            {step === 1 && (
                                <div className="shift-step">
                                    <ShiftPending businessId={businessId} branchId={register.branch_id} />
                                    <div className="shift-hero">
                                        <span className="shift-hero__label">Vendiste</span>
                                        <span className="shift-hero__value">{money(salesTotal)}</span>
                                        <span className="shift-hero__hint">{summary.orders_count ?? 0} {(summary.orders_count ?? 0) === 1 ? 'venta' : 'ventas'}</span>
                                    </div>
                                    <div className="shift-methods">
                                        <div><span>Efectivo</span><strong>{money(m.cash || 0)}</strong></div>
                                        <div><span>Tarjeta</span><strong>{money(m.card || 0)}</strong></div>
                                        <div><span>Transferencia</span><strong>{money(m.transfer || 0)}</strong></div>
                                    </div>
                                    {cardFee.gross > 0 && (
                                        <KeyValue items={[
                                            { label: 'Cobrado con tarjeta', value: money(cardFee.gross) },
                                            { label: `Comisión Mercado Pago (${cardFee.label})`, value: `−${money(cardFee.total)}` },
                                            { label: 'Te quedan de tarjeta', value: money(cardFee.net) },
                                        ]} />
                                    )}
                                    {cardFee.gross > 0 && <p className="shift-note">La comisión la absorbe el negocio: al cliente no se le cobra. Es un estimado; no cambia lo que debe haber en caja.</p>}

                                    <h3 className="shift-title">Lo que se vendió</h3>
                                    {groups.length === 0 ? (
                                        <EmptyState compact icon="receipt" title="Sin ventas en este turno" description="Cuando cobres órdenes aparecerán aquí por categoría." />
                                    ) : (
                                        <div className="shift-groups">
                                            {groups.map(g => (
                                                <div key={g.category} className="shift-group">
                                                    <div className="shift-group__head"><span>{g.category} · {g.qty}</span><strong>{money(g.amount)}</strong></div>
                                                    {g.items.map(it => (
                                                        <div key={it.name} className="shift-line"><span className="shift-line__name">{it.name}</span><span className="shift-line__qty tabular">× {it.qty}</span><span className="shift-line__amount tabular">{money(itemNet(it))}</span></div>
                                                    ))}
                                                    {(g.extras || []).map(ex => (
                                                        <div key={`x-${ex.name}`} className="shift-line shift-line--extra"><span className="shift-line__name">+ {ex.name}</span><span className="shift-line__qty tabular">× {ex.qty}</span><span className="shift-line__amount tabular">{money(ex.amount)}</span></div>
                                                    ))}
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    <div className="shift-title-row">
                                        <h3 className="shift-title">Consumo del personal</h3>
                                        <Button size="sm" variant="secondary" leadingIcon="plus" onClick={() => setMealOpen(true)}>Agregar</Button>
                                    </div>
                                    {staff && staff.qty > 0 ? (
                                        <div className="shift-group">
                                            {staff.items.map(it => (
                                                <div key={it.name} className="shift-line">
                                                    <span>{it.name}{it.for ? ` · ${it.for}` : ''}</span>
                                                    <span className="tabular">× {it.qty}</span>
                                                </div>
                                            ))}
                                        </div>
                                    ) : (
                                        <p className="shift-note">Si alguien del equipo comió algo en el turno, agrégalo aquí. No cuenta como venta ni como gasto.</p>
                                    )}
                                </div>
                            )}

                            {step === 2 && balance && (
                                <div className="shift-step">
                                    <FormField label="Sueldo que retiras de la caja" htmlFor="sc-payroll" hint="Lo que sacas hoy como pago. Se resta de lo que debe haber." optional
                                        error={payrollTooBig ? `Es más de lo que hay en caja: puedes retirar hasta ${money(balance.expected + balance.payroll)}.` : undefined}>
                                        <CurrencyInput id="sc-payroll" placeholder="0.00" value={payroll} onChange={(e) => setPayroll(e.target.value)} />
                                    </FormField>

                                    <div className="shift-ledger">
                                        <div><span>Fondo inicial</span><span className="tabular">{money(balance.startAmount)}</span></div>
                                        <div><span>+ Ventas en efectivo</span><span className="tabular">{money(balance.cashSales)}</span></div>
                                        {balance.cashIn > 0 && <div><span>+ Entradas</span><span className="tabular">{money(balance.cashIn)}</span></div>}
                                        {balance.otherOut > 0 && <div><span>− Gastos y salidas</span><span className="tabular">{money(balance.otherOut)}</span></div>}
                                        {balance.refunds > 0 && <div><span>− Devoluciones</span><span className="tabular">{money(balance.refunds)}</span></div>}
                                        {balance.payroll > 0 && <div><span>− Sueldo retirado</span><span className="tabular">{money(balance.payroll)}</span></div>}
                                        <div className="shift-ledger__total"><span>Debe haber en caja</span><span className="tabular">{money(balance.expected)}</span></div>
                                    </div>

                                    <FormField label="Efectivo que contaste en el cajón" htmlFor="sc-counted">
                                        <CurrencyInput id="sc-counted" placeholder="0.00" value={counted} onChange={(e) => setCounted(e.target.value)} hero data-autofocus />
                                    </FormField>

                                    {counted !== '' && (
                                        <div ref={resultRef} className={`shift-result shift-result--${diffTone}`} role="status">
                                            <Icon name={diffTone === 'ok' ? 'checkCircle' : 'alert'} size={24} />
                                            <div>
                                                <strong>{diffText}</strong>
                                                <span>{diffTone === 'ok' ? 'Lo contado coincide con lo que debe haber.' : 'Cuenta de nuevo el efectivo; si es correcto, explica el motivo en las notas.'}</span>
                                            </div>
                                        </div>
                                    )}

                                    <FormField label="Fondo para el siguiente turno" htmlFor="sc-keep" hint={`Se queda en el cajón. Se entregan ${money(balance.deliver)}.`}
                                        error={keepTooBig ? `Solo contaste ${money(num(counted))}.` : undefined}>
                                        <div className="shift-keep">
                                            <CurrencyInput id="sc-keep" placeholder="0.00" value={keepFloat} onChange={(e) => setKeepFloat(e.target.value)} />
                                            <Button variant="tinted" size="sm" onClick={() => setKeepFloat(String(config.defaultKeepFloat))}>Usar {money(config.defaultKeepFloat)}</Button>
                                        </div>
                                    </FormField>

                                    <FormField
                                        label="Notas del cierre"
                                        htmlFor="sc-notes"
                                        optional={!needsNotes}
                                        hint={needsNotes ? `Obligatorias: la diferencia es mayor a ${money(config.differenceThreshold)}.` : undefined}
                                        error={needsNotes && !notes.trim() ? 'Escribe qué pasó con la diferencia.' : undefined}
                                    >
                                        <Textarea id="sc-notes" rows={2} placeholder="Comentarios para el dueño…" value={notes} onChange={(e) => setNotes(e.target.value)} />
                                    </FormField>
                                </div>
                            )}

                            {step === 3 && balance && (
                                <div className="shift-step">
                                    <div className="shift-final">
                                        <div><span>Vendiste</span><strong>{money(salesTotal)}</strong></div>
                                        <div><span>Cuadre</span><strong className={`is-${diffTone}`}>{diffText}</strong></div>
                                        <div><span>Entregas</span><strong>{money(balance.deliver)}</strong></div>
                                    </div>

                                    <h3 className="shift-title">Reporte para el dueño</h3>
                                    {info === null && !infoFailed ? (
                                        <LoadingState inline label="Revisando WhatsApp…" />
                                    ) : (
                                        <>
                                            {queueMode ? (
                                                <InlineAlert tone="info" title="El reporte saldrá solo">
                                                    Al finalizar, el corte y el reporte para el dueño se mandan automáticamente en cuanto haya internet. Si prefieres, también puedes copiar el mensaje y mandarlo tú.
                                                </InlineAlert>
                                            ) : infoFailed ? (
                                                <InlineAlert tone="warning" title="No pude revisar WhatsApp">
                                                    Parece que no hay conexión. Copia el mensaje y mándalo tú desde tu WhatsApp.
                                                </InlineAlert>
                                            ) : !hasRecipients ? (
                                                <InlineAlert tone="info" title="No hay números para recibir el reporte">
                                                    {isOwner
                                                        ? <>Agrégalos en <ButtonLink href="/dashboard/settings/whatsapp" variant="plain" size="sm">WhatsApp</ButtonLink> para que se envíe solo, o mándalo tú con los botones de abajo.</>
                                                        : 'El dueño todavía no configuró números. Copia el mensaje y mándaselo por WhatsApp.'}
                                                </InlineAlert>
                                            ) : info && info.whatsapp !== 'connected' ? (
                                                <InlineAlert tone="warning" title="WhatsApp del negocio no está conectado">
                                                    El envío automático no está disponible. Copia el mensaje o ábrelo en tu WhatsApp para mandarlo tú.
                                                </InlineAlert>
                                            ) : autoFailed ? (
                                                <InlineAlert tone="warning" title="No se pudo enviar el reporte">
                                                    Puedes intentarlo de nuevo o mandarlo tú desde tu WhatsApp con los botones de abajo.
                                                </InlineAlert>
                                            ) : null}

                                            {hasRecipients && info && info.whatsapp === 'connected' && (
                                                <p className="shift-note">Se enviará a: {info.recipients.join(' · ')}</p>
                                            )}
                                            {hasRecipients && info && info.whatsapp === 'connected' && (
                                                <div className="shift-send">
                                                    <Button variant={autoFresh ? 'secondary' : 'primary'} leadingIcon="send" onClick={sendReport} loading={sending}>
                                                        {autoFresh ? 'Reenviar reporte' : sent ? 'Enviar de nuevo' : 'Enviar reporte por WhatsApp'}
                                                    </Button>
                                                    <Button variant="plain" onClick={() => setShowReport(v => !v)}>{showReport ? 'Ocultar reporte' : 'Ver el reporte'}</Button>
                                                </div>
                                            )}
                                            {sent && (
                                                <ul className="shift-sent">
                                                    {sent.results.map((r, i) => (
                                                        <li key={i} className={r.ok ? 'is-ok' : 'is-bad'}>
                                                            <Icon name={r.ok ? 'checkCircle' : 'alertCircle'} size={18} />
                                                            <span>{r.to ? `${r.to} · ` : ''}{r.ok ? (sent.sig === sig ? 'enviado' : 'enviado (antes de tus últimos cambios)') : r.error}</span>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}

                                            {showManual && (
                                                <div className="shift-send">
                                                    <Button variant={manualFresh ? 'secondary' : 'primary'} leadingIcon="copy" onClick={copyReport}>
                                                        {manualFresh ? 'Copiar otra vez' : 'Copiar mensaje'}
                                                    </Button>
                                                    {(info?.chats?.length ? info.chats : [undefined]).map((chat, i) => (
                                                        <ButtonLink
                                                            key={chat || 'any'}
                                                            href={chatLink(chat)}
                                                            variant="secondary"
                                                            leadingIcon="external"
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            onClick={() => setManualSig(sig)}
                                                        >
                                                            {info?.chats && info.chats.length > 1 ? `Abrir WhatsApp (${info.recipients[i]})` : 'Abrir WhatsApp'}
                                                        </ButtonLink>
                                                    ))}
                                                </div>
                                            )}
                                            {manualFresh && (
                                                <p className="shift-note">Cuando lo mandes en WhatsApp, vuelve aquí y finaliza el turno.</p>
                                            )}
                                        </>
                                    )}
                                    {(showReport || showManual) && (info !== null || infoFailed) && (
                                        <pre className="shift-report" aria-label="Vista previa del reporte">{reportText}</pre>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </div>
            </Modal>

            <StaffMealModal
                open={mealOpen}
                onClose={() => setMealOpen(false)}
                businessId={businessId}
                registerId={register.id}
                userId={userId}
                onSaved={loadSummary}
            />
        </>
    )
}
