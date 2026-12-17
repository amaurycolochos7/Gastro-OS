'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { CashRegister, CashMovement, CashRegisterSummary } from '@/lib/types'
import { useBusiness } from '@/lib/context/BusinessContext'
import CashClosingPreview from './CashClosingPreview'
import { CloseShiftWizard, type ShiftClosed } from './CloseShiftWizard'
import { StaffMealModal } from './StaffMealModal'
import { money, computeCardFee } from '@/lib/cash/report'
import { useToast } from '@/components/ui/Toast'
import { useDialog } from '@/lib/context/DialogContext'
import { Modal } from '@/components/ui/Overlay'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card, Chips, KeyValue, ListGroup, ListRow, StatCard } from '@/components/ui/Data'
import { CurrencyInput, FormField, Input } from '@/components/ui/Field'
import { EmptyState, InlineAlert, LoadingState } from '@/components/ui/Feedback'
import { isOnline, isTransientError } from '@/lib/offline/net'
import { hasPending, onSynced, pendingOps, subscribeSync, type SyncState } from '@/lib/offline/outbox'
import { buildLocalSummary, effectiveRegister, loadServerRegister, pendingMovements, pendingPayments, queueMovement, queueOpenRegister, saveServerRegister, saveSummarySnapshot } from '@/lib/offline/cash-local'
import { Icon } from '@/components/ui/Icon'
import { Page, PageHeader, Section } from '@/components/ui/Page'

type PaymentRow = {
    id: string; amount: number; method: string; paid_at: string; created_by: string
    business_id: string; cash_register_id: string; orders: { folio: string } | null
}
type StaffMealRow = { id: string; name_snapshot: string; quantity: number; for_name: string | null }

const METHOD_LABEL: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
const hm = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false })

export default function CashPage() {
    const { businessId, businessName, userId, role, branchId, branches, loading: businessLoading } = useBusiness()
    const branchPrints = (branches.find((b) => b.id === branchId)?.print_enabled) !== false
    const [sync, setSync] = useState<SyncState | null>(null)
    const [pendingSales, setPendingSales] = useState<CashMovement[]>([])
    useEffect(() => subscribeSync(setSync), [])
    const supabase = useMemo(() => createClient(), [])
    const toast = useToast()
    const { confirm } = useDialog()

    const [register, setRegister] = useState<CashRegister | null>(null)
    const [movements, setMovements] = useState<CashMovement[]>([])
    const [saleMovements, setSaleMovements] = useState<CashMovement[]>([])
    const [loading, setLoading] = useState(true)
    const [config, setConfig] = useState({ defaultKeepFloat: 150, differenceThreshold: 20, cardFeePercent: 3.5, cardFeeVatPercent: 16 })

    const [openingAmount, setOpeningAmount] = useState('')
    const [opening, setOpening] = useState(false)
    const [movementAmount, setMovementAmount] = useState('')
    const [movementReason, setMovementReason] = useState('')
    const [savingMovement, setSavingMovement] = useState(false)

    const [showClose, setShowClose] = useState(false)
    // Desde «Antes del corte» se va a resolver un pendiente y se regresa al arqueo.
    useEffect(() => {
        if (new URLSearchParams(window.location.search).get('close') !== '1') return
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setShowClose(true)
        window.history.replaceState(null, '', '/dashboard/cash')
    }, [])
    const [closed, setClosed] = useState<ShiftClosed | null>(null)
    const [closedRegister, setClosedRegister] = useState<CashRegister | null>(null)

    const [liveSummary, setLiveSummary] = useState<CashRegisterSummary | null>(null)
    const [staffMeals, setStaffMeals] = useState<StaffMealRow[]>([])
    const [mealOpen, setMealOpen] = useState(false)
    const [selectedMovement, setSelectedMovement] = useState<CashMovement | null>(null)

    // Nombre de quien cierra, para el ticket de corte (sesión local, sin consulta al servidor).
    const [closerName, setCloserName] = useState('')
    useEffect(() => {
        let alive = true
        createClient().auth.getSession().then(({ data }) => {
            const u = data.session?.user
            const meta = (u?.user_metadata || {}) as { full_name?: string; name?: string }
            if (alive) setCloserName(meta.full_name || meta.name || u?.email || '')
        })
        return () => { alive = false }
    }, [userId])

    // Resumen del turno (ventas, esperado en caja) y consumo del personal.
    // Con internet y todo subido: el resumen oficial del servidor. Sin internet, o con cosas por subir: el cálculo del
    // dispositivo (servidor + lo pendiente), así lo que se ve ya incluye lo hecho sin conexión.
    const loadLive = useCallback(async (reg: CashRegister) => {
        const ops = businessId ? await pendingOps(businessId) : []
        let summary: CashRegisterSummary | null = null
        let meals: StaffMealRow[] = []
        if (isOnline()) {
            const [{ data: sum, error }, { data: ml }] = await Promise.all([
                ops.length === 0 ? supabase.rpc('get_cash_register_summary', { p_cash_register_id: reg.id }) : Promise.resolve({ data: null, error: null }),
                supabase.from('staff_meals').select('id, name_snapshot, quantity, for_name')
                    .eq('cash_register_id', reg.id).is('deleted_at', null).order('created_at', { ascending: false }),
            ])
            if (!error && sum) { summary = sum as CashRegisterSummary; void saveSummarySnapshot(summary) }
            meals = (ml as StaffMealRow[]) || []
        }
        if (!summary && businessId && userId) summary = (await buildLocalSummary(businessId, userId, reg, ops)).summary
        setLiveSummary(summary)
        setStaffMeals(meals)
        setPendingSales(pendingPayments(ops, reg.id).map((p) => ({
            id: `sale-${p.id}`, cash_register_id: reg.id, business_id: reg.business_id, type: 'in' as const, amount: p.amount,
            reason: `Venta — Orden ${p.folio} (${METHOD_LABEL[p.method] || p.method})`, created_by: userId || '', created_at: p.paid_at, deleted_at: null,
        })))
    }, [supabase, businessId, userId])

    // Ventas cobradas en este turno, como "movimiento" de solo lectura junto a los manuales.
    const loadSales = useCallback(async (registerId: string) => {
        const { data: payments } = await supabase
            .from('payments')
            .select('id, amount, method, paid_at, created_by, business_id, cash_register_id, orders(folio)')
            .eq('cash_register_id', registerId)
            .eq('status', 'paid')
            .is('deleted_at', null)
            .order('paid_at', { ascending: false })
        setSaleMovements(((payments || []) as unknown as PaymentRow[]).map((p) => ({
            id: `sale-${p.id}`,
            cash_register_id: p.cash_register_id,
            business_id: p.business_id,
            type: 'in' as const,
            amount: p.amount,
            reason: `Venta — Orden ${p.orders?.folio || ''} (${METHOD_LABEL[p.method] || p.method})`,
            created_by: p.created_by,
            created_at: p.paid_at,
            deleted_at: null,
        })))
    }, [supabase])

    const loadMovements = useCallback(async (registerId: string) => {
        const { data } = await supabase.from('cash_movements').select('*')
            .eq('cash_register_id', registerId).is('deleted_at', null).order('created_at', { ascending: false })
        // + los movimientos hechos sin internet que aún no suben
        const server = (data as CashMovement[]) || []
        const have = new Set(server.map((m) => m.id))
        const local = businessId ? pendingMovements(await pendingOps(businessId), registerId).filter((m) => !have.has(m.id)) : []
        setMovements(local.concat(server))
    }, [supabase, businessId])

    // silent: recarga en segundo plano (sin pantalla de "Cargando", para no cerrar el corte que se esté haciendo)
    const loadCashRegister = useCallback(async (silent = false) => {
        if (!userId || !businessId) return
        if (!silent) setLoading(true)
        // Turno del servidor (o el último conocido si no hay internet) + abrir/cerrar hechos aquí que aún no suben
        let serverReg: CashRegister | null = null
        try {
            const { data, error } = await supabase
                .from('cash_registers').select('*')
                .eq('branch_id', branchId ?? '').eq('opened_by', userId).eq('status', 'open').is('deleted_at', null)
                .maybeSingle()
            if (error) throw error
            serverReg = (data as CashRegister | null) ?? null
            void saveServerRegister(`${businessId}:${branchId}`, userId, serverReg)
        } catch {
            serverReg = (await loadServerRegister(`${businessId}:${branchId}`, userId)).reg
        }
        const openRegister = effectiveRegister(await pendingOps(businessId), serverReg, userId, branchId)
        if (openRegister) {
            setRegister(openRegister)
            await Promise.all([loadMovements(openRegister.id), loadSales(openRegister.id), loadLive(openRegister)])
        } else {
            setRegister(null); setMovements([]); setSaleMovements([]); setPendingSales([]); setLiveSummary(null); setStaffMeals([])
        }
        setLoading(false)
    }, [supabase, userId, businessId, branchId, loadMovements, loadSales, loadLive])

    // Al terminar de subirse lo hecho sin internet, se recarga con lo oficial del servidor.
    useEffect(() => onSynced(() => { void loadCashRegister(true) }), [loadCashRegister])

    useEffect(() => {
        if (businessLoading || !userId || !businessId) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
        loadCashRegister()
        supabase.from('businesses').select('default_keep_float_amount, cash_difference_threshold, card_fee_percent, card_fee_vat_percent').eq('id', businessId).single()
            .then(({ data }) => {
                if (data) setConfig({
                    defaultKeepFloat: data.default_keep_float_amount || 150,
                    differenceThreshold: data.cash_difference_threshold || 20,
                    cardFeePercent: Number(data.card_fee_percent ?? 3.5),
                    cardFeeVatPercent: Number(data.card_fee_vat_percent ?? 16),
                })
            })
    }, [businessLoading, userId, businessId, loadCashRegister, supabase])

    const allMovements = [...movements, ...saleMovements, ...pendingSales].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )

    const handleOpenCash = async () => {
        if (!userId || !businessId || opening) return
        setOpening(true)
        const amount = parseFloat(openingAmount) || 0
        // Con internet y nada pendiente: directo, como siempre. Sin internet (o con cambios por subir): a la cola.
        let queued = false
        if (isOnline() && !(await hasPending())) {
            const { error } = await supabase.from('cash_registers').insert({
                business_id: businessId, branch_id: branchId, status: 'open', opened_by: userId, opening_amount: amount,
            })
            if (error) {
                if (!isTransientError(error)) { setOpening(false); toast.error('No se pudo abrir la caja. Intenta de nuevo.'); return }
                queued = true
            }
        } else queued = true
        if (queued) {
            await queueOpenRegister(businessId, userId, amount, branchId)
            toast.success('Caja abierta sin internet. Se subirá sola al volver la conexión.')
        }
        setOpening(false)
        setOpeningAmount('')
        loadCashRegister(true)
    }

    const handleAddMovement = async (type: 'in' | 'out') => {
        const amount = parseFloat(movementAmount)
        if (!register || !userId || !(amount > 0) || !movementReason.trim() || savingMovement) return
        if (type === 'out' && liveSummary && amount > liveSummary.expected_cash + 0.005) {
            toast.error(`En la caja solo hay $${Math.max(0, liveSummary.expected_cash).toFixed(2)}`)
            return
        }
        setSavingMovement(true)
        let queued = false
        if (isOnline() && !(await hasPending())) {
            const { error } = await supabase.from('cash_movements').insert({
                cash_register_id: register.id, business_id: register.business_id, type,
                amount, reason: movementReason.trim(), created_by: userId,
            })
            if (error) {
                if (!isTransientError(error)) { setSavingMovement(false); toast.error('No se pudo guardar el movimiento. Intenta de nuevo.'); return }
                queued = true
            }
        } else queued = true
        if (queued) await queueMovement(register.business_id, userId, register.id, type, amount, movementReason.trim())
        setSavingMovement(false)
        setMovementAmount(''); setMovementReason('')
        toast.success(type === 'in' ? 'Entrada registrada' : 'Salida registrada')
        await Promise.all([loadMovements(register.id), loadLive(register)])
    }

    const handleUndoMeal = async (m: StaffMealRow) => {
        const ok = await confirm({
            title: 'Quitar consumo',
            message: `¿Quitar ${m.quantity} × ${m.name_snapshot} del consumo del personal? Regresa al inventario.`,
            confirmText: 'Quitar',
            variant: 'danger',
        })
        if (!ok || !register) return
        if (!isOnline()) { toast.error('Sin internet no se puede quitar el consumo del personal.'); return }
        const { error } = await supabase.from('staff_meals').update({ deleted_at: new Date().toISOString() }).eq('id', m.id)
        if (error) { toast.error('No se pudo quitar. Intenta de nuevo.'); return }
        loadLive(register)
    }

    const handleClosed = (r: ShiftClosed) => {
        setClosedRegister(register)
        setClosed(r)
        setShowClose(false)
    }

    if (businessLoading || loading) {
        return <Page><PageHeader title="Caja" /><LoadingState label="Cargando caja…" /></Page>
    }

    // Turno cerrado: confirmación con el cuadre y el ticket (la pantalla sigue en el turno hasta cerrar este aviso).
    const finishClosed = () => {
        setClosed(null); setClosedRegister(null); setRegister(null)
        setMovements([]); setSaleMovements([]); setLiveSummary(null); setStaffMeals([])
    }
    const cardFeeCfg = { percent: config.cardFeePercent, vatPercent: config.cardFeeVatPercent }
    const closedCardFee = computeCardFee(closed?.summary.totals.sales_by_method?.card || 0, cardFeeCfg)
    const closedModal = (
        <>
            <Modal
                open={!!(closed && closedRegister)}
                dismissable={false}
                hideClose
                size="sm"
                footer={
                    <>
                        <Button variant="secondary" onClick={finishClosed}>Listo</Button>
                        {branchPrints && <Button variant="primary" leadingIcon="printer" onClick={() => window.print()}>Imprimir corte</Button>}
                    </>
                }
            >
                {closed && (
                    <div className="shift-done">
                        <span className="shift-done__icon" aria-hidden="true"><Icon name="checkCircle" size={40} /></span>
                        <h2>Turno cerrado</h2>
                        <p>
                            {Math.abs(closed.difference) < 0.005 ? 'La caja cuadra perfecto.'
                                : closed.difference < 0 ? `Faltan ${money(-closed.difference)}.` : `Sobran ${money(closed.difference)}.`}
                        </p>
                        <KeyValue items={[
                            { label: 'Entrega', value: money(closed.summary.withdrawn_cash ?? 0) },
                            { label: 'Se queda de fondo', value: money(closed.summary.keep_float_amount ?? 0) },
                            ...(closedCardFee.gross > 0 ? [
                                { label: `Comisión Mercado Pago (${closedCardFee.label})`, value: `−${money(closedCardFee.total)}` },
                                { label: 'Te quedan de tarjeta', value: money(closedCardFee.net) },
                            ] : []),
                            { label: 'Reporte por WhatsApp', value: closed.queued ? 'Saldrá al volver el internet' : closed.reportSent ? `Enviado a ${closed.reportSent.filter(r => r.ok).length}` : 'No enviado' },
                            ...(closed.queued ? [{ label: 'Corte oficial', value: 'Se confirma al subir' }] : []),
                        ]} />
                    </div>
                )}
            </Modal>
            {closed && closedRegister && (
                <CashClosingPreview
                    businessName={businessName || 'GastroOS'}
                    registerId={closedRegister.id}
                    openedAt={closedRegister.opened_at}
                    closedAt={new Date().toISOString()}
                    closedBy={closerName || 'Usuario'}
                    summary={closed.summary}
                    countedCash={closed.counted}
                    calculatedDifference={closed.difference}
                    closingNotes={closed.notes}
                    cardFee={cardFeeCfg}
                />
            )}
        </>
    )

    // Caja cerrada: abrir turno
    if (!register) {
        return (
            <Page width="narrow">
                <div className="pv-return"><ButtonLink href="/dashboard/pos" variant="secondary" size="lg" leadingIcon="chevronLeft">Vender</ButtonLink></div>
                <PageHeader title="Caja" subtitle="Abre tu turno para empezar a cobrar." />
                <Card padLg>
                    <form className="ui-form" onSubmit={(e) => { e.preventDefault(); handleOpenCash() }}>
                        <FormField label="Fondo inicial" htmlFor="co-open" hint="El efectivo con el que empiezas el turno.">
                            <CurrencyInput id="co-open" placeholder="0.00" value={openingAmount} onChange={(e) => setOpeningAmount(e.target.value)} hero data-autofocus />
                        </FormField>
                        <Chips label="Fondos frecuentes" value={openingAmount} onChange={setOpeningAmount}
                            options={['200', '500', '1000'].map((v) => ({ value: v, label: `$${v}` }))} />
                        <Button type="submit" variant="primary" size="lg" leadingIcon="banknote" loading={opening}>Abrir caja</Button>
                    </form>
                </Card>
                {closedModal}
            </Page>
        )
    }

    const sales = liveSummary?.sales_total ?? 0
    const orders = liveSummary?.orders_count ?? 0
    const expected = liveSummary?.expected_cash ?? register.opening_amount
    const outs = liveSummary?.totals.cash_out ?? 0

    return (
        <Page>
            <div className="pv-return"><ButtonLink href="/dashboard/pos" variant="secondary" size="lg" leadingIcon="chevronLeft">Vender</ButtonLink></div>
            <PageHeader
                title="Caja"
                subtitle={`Turno abierto desde las ${hm(register.opened_at)}`}
                actions={<>
                    <Button variant="secondary" size="lg" leadingIcon="lock" onClick={() => setShowClose(true)}>Arqueo y cerrar turno</Button>
                </>}
            />

            {sync && (sync.pending > 0 || sync.failed.length > 0) && (
                <InlineAlert tone={sync.failed.length > 0 ? 'danger' : 'warning'} title={sync.failed.length > 0 ? 'Hay cambios que no se pudieron subir' : 'Cambios hechos sin internet por subir'}>
                    {sync.failed.length > 0
                        ? `${sync.failed.length} cambio(s) fueron rechazados por el servidor. Revísalos en el Punto de venta (botón rojo arriba).`
                        : `${sync.pending} cambio(s) esperan conexión. Lo que ves es un cálculo de este dispositivo; el oficial se confirma al subirlos.`}
                </InlineAlert>
            )}

            <div className="ui-stat-grid">
                <StatCard label="Vendido en el turno" value={money(sales)} hint={`${orders} ${orders === 1 ? 'venta' : 'ventas'}`} icon="receipt" />
                <StatCard label="Debe haber en caja" value={money(expected)} hint={`Fondo inicial ${money(register.opening_amount)}`} icon="banknote" />
                <StatCard label="Salidas" value={money(outs)} hint="Gastos y retiros del turno" icon="arrowRight" />
            </div>

            <Section title="Gastos y movimientos" description="Registra lo que sale o entra al cajón fuera de las ventas (compras, cambio, etc.).">
                <Card>
                    <form className="ui-form" onSubmit={(e) => e.preventDefault()}>
                        <Chips label="Motivos frecuentes" value={movementReason} onChange={setMovementReason}
                            options={['Compra de hielo', 'Compra de insumos', 'Gas', 'Cambio', 'Retiro de efectivo'].map((v) => ({ value: v, label: v }))} />
                        <div className="ui-form-row">
                            <FormField label="Monto" htmlFor="cm-amount">
                                <CurrencyInput id="cm-amount" placeholder="0.00" value={movementAmount} onChange={(e) => setMovementAmount(e.target.value)} />
                            </FormField>
                            <FormField label="Motivo" htmlFor="cm-reason">
                                <Input id="cm-reason" placeholder="Ej. Compra de hielo" value={movementReason} onChange={(e) => setMovementReason(e.target.value)} autoComplete="off" />
                            </FormField>
                        </div>
                        <div className="shift-actions">
                            <Button variant="secondary" leadingIcon="plus" loading={savingMovement}
                                disabled={!(parseFloat(movementAmount) > 0) || !movementReason.trim()} onClick={() => handleAddMovement('in')}>Entrada</Button>
                            <Button variant="danger-tinted" leadingIcon="minus" loading={savingMovement}
                                disabled={!(parseFloat(movementAmount) > 0) || !movementReason.trim()} onClick={() => handleAddMovement('out')}>Salida</Button>
                        </div>
                    </form>
                </Card>
            </Section>

            <Section
                title="Consumo del personal"
                description="Lo que come el equipo. No cuenta como venta ni gasto; sí descuenta inventario y va en el reporte."
                actions={<Button size="sm" variant="secondary" leadingIcon="plus" onClick={() => { if (!isOnline()) { toast.error('Sin internet no se puede registrar consumo del personal.'); return } setMealOpen(true) }}>Agregar</Button>}
            >
                {staffMeals.length === 0 ? (
                    <EmptyState compact icon="utensils" title="Sin consumo registrado" description="Si alguien del equipo comió algo, regístralo aquí." />
                ) : (
                    <ListGroup>
                        {staffMeals.map(m => (
                            <ListRow
                                key={m.id}
                                icon="utensils"
                                title={`${m.quantity} × ${m.name_snapshot}`}
                                subtitle={m.for_name || undefined}
                                trailing={<Button size="sm" variant="plain" leadingIcon="trash" onClick={() => handleUndoMeal(m)}>Quitar</Button>}
                            />
                        ))}
                    </ListGroup>
                )}
            </Section>

            <Section title="Movimientos del turno">
                {allMovements.length === 0 ? (
                    <EmptyState compact icon="receipt" title="Aún no hay movimientos" description="Las ventas cobradas y tus entradas y salidas aparecerán aquí." />
                ) : (
                    <ListGroup>
                        {allMovements.map(m => {
                            const isSale = m.id.startsWith('sale-')
                            return (
                                <ListRow
                                    key={m.id}
                                    icon={isSale ? 'receipt' : m.type === 'in' ? 'plus' : 'minus'}
                                    title={m.reason}
                                    subtitle={hm(m.created_at)}
                                    value={<span className={m.type === 'in' ? 'shift-amount shift-amount--in' : 'shift-amount shift-amount--out'}>{m.type === 'in' ? '+' : '−'}{money(m.amount)}</span>}
                                    chevron
                                    onClick={() => setSelectedMovement(m)}
                                />
                            )
                        })}
                    </ListGroup>
                )}
            </Section>

            <CloseShiftWizard
                open={showClose}
                onClose={() => setShowClose(false)}
                register={register}
                businessId={register.business_id}
                businessName={businessName || 'GastroOS'}
                cashierName={closerName}
                userId={userId!}
                isOwner={role === 'OWNER'}
                config={config}
                onClosed={handleClosed}
            />

            <StaffMealModal
                open={mealOpen}
                onClose={() => setMealOpen(false)}
                businessId={register.business_id}
                registerId={register.id}
                userId={userId!}
                onSaved={() => loadLive(register)}
            />

            {closedModal}

            <Modal
                open={!!selectedMovement}
                onClose={() => setSelectedMovement(null)}
                size="sm"
                title={selectedMovement ? (selectedMovement.id.startsWith('sale-') ? 'Venta cobrada' : selectedMovement.type === 'in' ? 'Entrada de efectivo' : 'Salida de efectivo') : undefined}
            >
                {selectedMovement && (
                    <div className="stack">
                        <p className={`shift-amount-big shift-amount--${selectedMovement.type}`}>
                            {selectedMovement.type === 'in' ? '+' : '−'}{money(selectedMovement.amount)}
                        </p>
                        <KeyValue items={[
                            { label: 'Motivo', value: selectedMovement.reason },
                            {
                                label: 'Fecha y hora',
                                value: new Date(selectedMovement.created_at).toLocaleString('es-MX', {
                                    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit',
                                }),
                            },
                        ]} />
                    </div>
                )}
            </Modal>
        </Page>
    )
}
