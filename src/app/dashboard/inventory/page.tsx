'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { InventoryItem, InventoryUnit, TrackMode, MovementType } from '@/lib/types'
import { Page, PageHeader } from '@/components/ui/Page'
import { Button, IconButton } from '@/components/ui/Button'
import { Chips, ListGroup, Toolbar, StatCard } from '@/components/ui/Data'
import { FormField, Input, Select, SearchInput, SegmentedControl, Switch, normalizeSearch } from '@/components/ui/Field'
import { Badge, BadgeTone, EmptyState, InlineAlert, LoadingState } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'

// Categorias sugeridas
const CATEGORY_SUGGESTIONS = ['Bebidas', 'Empaques', 'Extras', 'Limpieza', 'Insumos']

// Unidades disponibles
const UNIT_OPTIONS: { value: InventoryUnit; label: string }[] = [
    { value: 'pz', label: 'Pieza' },
    { value: 'paquete', label: 'Paquete' },
    { value: 'caja', label: 'Caja' },
    { value: 'litro', label: 'Litro' },
    { value: 'kg', label: 'Kilogramo' },
    { value: 'g', label: 'Gramo' },
    { value: 'ml', label: 'Mililitro' },
]

type MoveKind = 'adjustment' | 'entry' | 'waste'
type StockFilter = 'all' | 'low' | 'out'

/** Misma regla de siempre: ≤ 0 agotado; ≤ mínimo bajo. */
function getStockStatus(item: InventoryItem): { key: 'out' | 'low' | 'ok'; label: string; tone: BadgeTone } {
    if (item.stock_current <= 0) return { key: 'out', label: 'Agotado', tone: 'danger' }
    if (item.stock_current <= item.stock_min) return { key: 'low', label: 'Bajo', tone: 'warning' }
    return { key: 'ok', label: 'Disponible', tone: 'success' }
}

export default function InventoryPage() {
    const { businessId, loading: businessLoading } = useBusiness()
    const { confirm } = useDialog()
    const toast = useToast()
    const [items, setItems] = useState<InventoryItem[]>([])
    const [loading, setLoading] = useState(true)
    const [showNewModal, setShowNewModal] = useState(false)
    const [showMovementModal, setShowMovementModal] = useState(false)
    const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null)
    const [movementType, setMovementType] = useState<MoveKind>('entry')
    const [search, setSearch] = useState('')
    const [filter, setFilter] = useState<StockFilter>('all')
    const supabase = createClient()

    const loadInventory = useCallback(async () => {
        if (!businessId) return

        const { data } = await supabase
            .from('inventory_items')
            .select('*')
            .eq('business_id', businessId)
            .eq('active', true)
            .is('deleted_at', null)
            .order('name')

        setItems(data || [])
        setLoading(false)
    }, [businessId, supabase])

    useEffect(() => {
        if (businessLoading || !businessId) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
        loadInventory()
    }, [businessLoading, businessId, loadInventory])

    const openMovementModal = (item: InventoryItem, type: MoveKind) => {
        setSelectedItem(item)
        setMovementType(type)
        setShowMovementModal(true)
    }

    const handleDeleteItem = async (item: InventoryItem) => {
        const confirmed = await confirm({
            title: `¿Eliminar "${item.name}"?`,
            message: 'Dejará de aparecer en el inventario y ya no podrá vincularse a productos.',
            confirmText: 'Eliminar',
            variant: 'danger',
        })
        if (!confirmed) return

        const { error } = await supabase
            .from('inventory_items')
            .update({ deleted_at: new Date().toISOString(), active: false })
            .eq('id', item.id)

        if (error) toast.error('No se pudo eliminar el artículo.')
        else toast.success('Artículo eliminado')
        loadInventory()
    }

    const header = (actions?: React.ReactNode) => (
        <PageHeader title="Inventario" subtitle={items.length ? `${items.length} ${items.length === 1 ? 'artículo' : 'artículos'}` : undefined} actions={actions} />
    )

    if (businessLoading || loading) {
        return <Page>{header()}<LoadingState label="Cargando inventario…" /></Page>
    }

    const lowCount = items.filter(i => getStockStatus(i).key === 'low').length
    const outCount = items.filter(i => getStockStatus(i).key === 'out').length
    const term = normalizeSearch(search.trim())
    const visible = items.filter(i => {
        const st = getStockStatus(i).key
        if (filter === 'low' && st !== 'low') return false
        if (filter === 'out' && st !== 'out') return false
        return !term || normalizeSearch(i.name).includes(term) || normalizeSearch(i.category || '').includes(term)
    })

    return (
        <Page>
            {header(<Button variant="primary" leadingIcon="plus" onClick={() => setShowNewModal(true)}>Artículo</Button>)}

            {items.length === 0 ? (
                <EmptyState
                    icon="box"
                    title="Aún no hay artículos"
                    description="Da de alta lo que quieras controlar: refrescos, empaques, insumos. Puedes vincularlos a productos del menú."
                    actions={<Button variant="primary" leadingIcon="plus" onClick={() => setShowNewModal(true)}>Agregar artículo</Button>}
                />
            ) : (
                <>
                    <div className="ui-stat-grid" style={{ marginBottom: 'var(--space-6)' }}>
                        <StatCard label="Artículos" value={String(items.length)} />
                        <StatCard label="Stock bajo" value={<span style={{ color: lowCount ? 'var(--warning)' : undefined }}>{lowCount}</span>} hint="En o por debajo del mínimo" />
                        <StatCard label="Agotados" value={<span style={{ color: outCount ? 'var(--danger)' : undefined }}>{outCount}</span>} />
                    </div>

                    <Toolbar>
                        <SearchInput className="ui-toolbar__search" value={search} onChange={setSearch} placeholder="Buscar artículo o categoría" label="Buscar artículo" />
                    </Toolbar>
                    <Chips<StockFilter>
                        label="Filtrar por estado de stock"
                        value={filter}
                        onChange={setFilter}
                        options={[
                            { value: 'all', label: 'Todos', count: items.length },
                            { value: 'low', label: 'Stock bajo', count: lowCount },
                            { value: 'out', label: 'Agotados', count: outCount },
                        ]}
                    />

                    {visible.length === 0 ? (
                        <EmptyState
                            icon="search"
                            title="Sin resultados"
                            description="No hay artículos con este filtro."
                            actions={<Button variant="secondary" onClick={() => { setSearch(''); setFilter('all') }}>Ver todos</Button>}
                        />
                    ) : (
                        <ListGroup>
                            {visible.map((item) => {
                                const status = getStockStatus(item)
                                return (
                                    <div key={item.id} className="ui-row inv-row">
                                        <span className="ui-row__main">
                                            <span className="ui-row__title" style={{ display: 'block' }}>{item.name}</span>
                                            <span className="ui-row__subtitle inv-row__meta">
                                                <Badge tone={status.tone} dot>{status.label}</Badge>
                                                {item.category && <span>{item.category}</span>}
                                                {item.track_mode === 'auto' && <span>Descuento automático</span>}
                                                <span>Mín. {item.stock_min} {item.unit}</span>
                                            </span>
                                        </span>
                                        <span className="inv-row__stock tabular" aria-label={`Existencia: ${item.stock_current} ${item.unit}`}>
                                            <strong>{item.stock_current}</strong> <span>{item.unit}</span>
                                        </span>
                                        <span className="inv-row__actions">
                                            <Button size="sm" variant="tinted" leadingIcon="plus" onClick={() => openMovementModal(item, 'entry')}>Entrada</Button>
                                            <Button size="sm" variant="secondary" onClick={() => openMovementModal(item, 'adjustment')}>Ajustar</Button>
                                            <Button size="sm" variant="secondary" onClick={() => openMovementModal(item, 'waste')}>Merma</Button>
                                            <IconButton icon="trash" variant="plain" className="is-danger" label={`Eliminar ${item.name}`} onClick={() => handleDeleteItem(item)} />
                                        </span>
                                    </div>
                                )
                            })}
                        </ListGroup>
                    )}
                </>
            )}

            {showNewModal && (
                <NewItemModal
                    businessId={businessId!}
                    onClose={() => setShowNewModal(false)}
                    onSaved={() => {
                        setShowNewModal(false)
                        toast.success('Artículo agregado')
                        loadInventory()
                    }}
                />
            )}

            {showMovementModal && selectedItem && (
                <MovementModal
                    item={selectedItem}
                    type={movementType}
                    onTypeChange={setMovementType}
                    businessId={businessId!}
                    onClose={() => {
                        setShowMovementModal(false)
                        setSelectedItem(null)
                    }}
                    onSaved={() => {
                        setShowMovementModal(false)
                        setSelectedItem(null)
                        toast.success('Stock actualizado')
                        loadInventory()
                    }}
                />
            )}
        </Page>
    )
}

// Modal para crear nuevo item
function NewItemModal({
    businessId,
    onClose,
    onSaved
}: {
    businessId: string
    onClose: () => void
    onSaved: () => void
}) {
    const [name, setName] = useState('')
    const [category, setCategory] = useState('')
    const [customCategory, setCustomCategory] = useState('')
    const [unit, setUnit] = useState<InventoryUnit>('pz')
    const [stockInitial, setStockInitial] = useState('')
    const [stockMin, setStockMin] = useState('')
    const [trackMode, setTrackMode] = useState<TrackMode>('manual')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const supabase = createClient()

    const handleSave = async () => {
        if (!name.trim()) return

        setSaving(true)
        setError(null)
        const finalCategory = category === 'Otro' ? customCategory : category

        const { error } = await supabase
            .from('inventory_items')
            .insert({
                business_id: businessId,
                name: name.trim(),
                category: finalCategory || null,
                unit,
                stock_current: stockInitial === '' ? 0 : Number(stockInitial),
                stock_min: stockMin === '' ? 0 : Number(stockMin),
                track_mode: trackMode,
            })

        if (!error) {
            onSaved()
        } else {
            setError('No se pudo guardar el artículo. Revisa tu conexión e inténtalo de nuevo.')
        }
        setSaving(false)
    }

    return (
        <Modal
            open
            onClose={onClose}
            title="Nuevo artículo"
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button variant="primary" onClick={handleSave} loading={saving} disabled={!name.trim()}>Guardar</Button>
                </>
            }
        >
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); handleSave() }}>
                {error && <InlineAlert tone="danger">{error}</InlineAlert>}
                <FormField label="Nombre" htmlFor="inv-name">
                    <Input id="inv-name" value={name} onChange={e => setName(e.target.value)} placeholder="Ej. Coca-Cola 600 ml" autoComplete="off" data-autofocus />
                </FormField>

                <FormField label="Categoría" htmlFor="inv-category" optional>
                    <Select id="inv-category" value={category} onChange={e => setCategory(e.target.value)}>
                        <option value="">Sin categoría</option>
                        {CATEGORY_SUGGESTIONS.map(cat => (
                            <option key={cat} value={cat}>{cat}</option>
                        ))}
                        <option value="Otro">Otra…</option>
                    </Select>
                </FormField>
                {category === 'Otro' && (
                    <FormField label="Nombre de la categoría" htmlFor="inv-category-custom">
                        <Input id="inv-category-custom" value={customCategory} onChange={e => setCustomCategory(e.target.value)} placeholder="Ej. Desechables" />
                    </FormField>
                )}

                <div className="ui-form-row">
                    <FormField label="Unidad" htmlFor="inv-unit">
                        <Select id="inv-unit" value={unit} onChange={e => setUnit(e.target.value as InventoryUnit)}>
                            {UNIT_OPTIONS.map(opt => (
                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                        </Select>
                    </FormField>
                    <FormField label="Stock inicial" htmlFor="inv-stock">
                        <Input id="inv-stock" type="number" inputMode="decimal" value={stockInitial} onChange={e => setStockInitial(e.target.value)} min="0" placeholder="0" />
                    </FormField>
                </div>

                <FormField label="Stock mínimo" htmlFor="inv-min" hint="Se marcará como “bajo” al llegar a este nivel.">
                    <Input id="inv-min" type="number" inputMode="decimal" value={stockMin} onChange={e => setStockMin(e.target.value)} min="0" placeholder="0" />
                </FormField>

                <div className="ui-setting">
                    <span className="ui-setting__text">
                        <span className="ui-setting__title">Descontar al vender</span>
                        <span className="ui-setting__desc">Ideal para refrescos, cervezas y empaques. Se descuenta al cobrar un producto vinculado.</span>
                    </span>
                    <Switch label="Descontar al vender" checked={trackMode === 'auto'} onChange={(v) => setTrackMode(v ? 'auto' : 'manual')} />
                </div>
                <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
            </form>
        </Modal>
    )
}

const MOVE_TITLE: Record<MoveKind, string> = {
    entry: 'Entrada de stock',
    adjustment: 'Ajustar stock',
    waste: 'Registrar merma',
}

// Modal para movimientos
function MovementModal({
    item,
    type,
    onTypeChange,
    businessId,
    onClose,
    onSaved
}: {
    item: InventoryItem
    type: MoveKind
    onTypeChange: (t: MoveKind) => void
    businessId: string
    onClose: () => void
    onSaved: () => void
}) {
    const [quantityText, setQuantityText] = useState('')
    const [reason, setReason] = useState('')
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const supabase = createClient()

    const quantity = quantityText === '' || quantityText === '-' ? 0 : Number(quantityText) || 0

    const getMovementType = (): MovementType => {
        switch (type) {
            case 'entry': return 'purchase'
            case 'waste': return 'waste'
            default: return 'manual_adjustment'
        }
    }

    const getDelta = (): number => {
        if (type === 'waste') return -Math.abs(quantity)
        if (type === 'entry') return Math.abs(quantity)
        return quantity // adjustment puede ser positivo o negativo
    }

    const handleSave = async () => {
        if (quantity === 0) return

        setSaving(true)
        setError(null)

        // getSession es local (sin viaje a Auth); RLS valida el JWT en el servidor igual.
        const { data: { session } } = await supabase.auth.getSession()
        const user = { user: session?.user ?? null }
        if (!user.user) {
            setError('Tu sesión expiró. Vuelve a iniciar sesión.')
            setSaving(false)
            return
        }

        const delta = getDelta()
        const movType = getMovementType()

        // 1. Actualizar stock directamente (deuda técnica documentada: no es atómico)
        const { error: updateError } = await supabase
            .from('inventory_items')
            .update({ stock_current: item.stock_current + delta })
            .eq('id', item.id)

        if (updateError) {
            setError('No se pudo actualizar el stock. Inténtalo de nuevo.')
            console.error('[Inventario] Error al actualizar stock:', updateError)
            setSaving(false)
            return
        }

        // 2. Registrar movimiento
        const { error: movError } = await supabase
            .from('inventory_movements')
            .insert({
                item_id: item.id,
                business_id: businessId,
                type: movType,
                delta: delta,
                reason: reason || null,
                created_by: user.user.id,
            })

        if (movError) {
            console.error('[Inventario] Error al registrar movimiento:', movError)
            // No bloquear - el stock ya se actualizó
        }

        onSaved()
    }

    const next = item.stock_current + getDelta()

    return (
        <Modal
            open
            onClose={onClose}
            size="sm"
            title={MOVE_TITLE[type]}
            description={item.name}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button variant={type === 'waste' ? 'danger' : 'primary'} onClick={handleSave} loading={saving} disabled={quantity === 0}>Aplicar</Button>
                </>
            }
        >
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); handleSave() }}>
                <SegmentedControl<MoveKind>
                    label="Tipo de movimiento"
                    value={type}
                    onChange={onTypeChange}
                    options={[
                        { value: 'entry', label: 'Entrada' },
                        { value: 'adjustment', label: 'Ajuste' },
                        { value: 'waste', label: 'Merma' },
                    ]}
                />

                {error && <InlineAlert tone="danger">{error}</InlineAlert>}

                <FormField
                    label={type === 'adjustment' ? 'Cantidad (usa − para restar)' : 'Cantidad'}
                    htmlFor="mov-qty"
                >
                    <Input
                        id="mov-qty"
                        type="number"
                        inputMode={type === 'adjustment' ? 'text' : 'decimal'}
                        value={quantityText}
                        onChange={e => setQuantityText(e.target.value)}
                        min={type === 'adjustment' ? undefined : 0}
                        placeholder="0"
                        trailing={item.unit}
                        data-autofocus
                    />
                </FormField>

                <FormField label="Motivo" htmlFor="mov-reason" optional>
                    <Input id="mov-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="Ej. Conteo físico, producto dañado" />
                </FormField>

                <div className="inv-preview" aria-live="polite">
                    <span>Actual <strong className="tabular">{item.stock_current} {item.unit}</strong></span>
                    <span aria-hidden="true">→</span>
                    <span>Nuevo <strong className="tabular" style={{ color: next < 0 ? 'var(--danger)' : undefined }}>{next} {item.unit}</strong></span>
                </div>
                <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
            </form>
        </Modal>
    )
}
