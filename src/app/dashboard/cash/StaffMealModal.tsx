'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { FormField, Input, QuantityControl, SearchInput, normalizeSearch } from '@/components/ui/Field'
import { EmptyState, LoadingState } from '@/components/ui/Feedback'
import { useToast } from '@/components/ui/Toast'
import { money } from '@/lib/cash/report'

type ProductRow = {
    id: string
    name: string
    price: number
    categories: { name: string; position: number | null } | null
}

type Group = { category: string; position: number; items: ProductRow[] }

/**
 * Consumo del personal: lo que se come el equipo durante el turno (una hamburguesa para el empleado).
 * No es venta ni gasto de caja; sí descuenta inventario y aparece en el reporte del turno.
 */
export function StaffMealModal({ open, onClose, businessId, registerId, userId, onSaved }: {
    open: boolean
    onClose: () => void
    businessId: string
    registerId: string
    userId: string
    onSaved: () => void
}) {
    const supabase = useMemo(() => createClient(), [])
    const toast = useToast()
    const [products, setProducts] = useState<ProductRow[] | null>(null)
    const [qty, setQty] = useState<Record<string, number>>({})
    const [query, setQuery] = useState('')
    const [forName, setForName] = useState('')
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        if (!open) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reinicia el formulario al abrir
        setQty({}); setQuery(''); setForName('')
        let alive = true
        supabase
            .from('products')
            .select('id, name, price, categories(name, position)')
            .eq('business_id', businessId)
            .eq('active', true)
            .is('deleted_at', null)
            .order('name')
            .then(({ data }) => { if (alive) setProducts((data as unknown as ProductRow[]) || []) })
        return () => { alive = false }
    }, [open, businessId, supabase])

    const groups: Group[] = useMemo(() => {
        const q = normalizeSearch(query)
        const map = new Map<string, Group>()
        for (const p of products || []) {
            if (q && !normalizeSearch(p.name).includes(q) && !normalizeSearch(p.categories?.name || '').includes(q)) continue
            const category = p.categories?.name || 'Otros'
            const g = map.get(category) || { category, position: p.categories?.position ?? 999, items: [] }
            g.items.push(p)
            map.set(category, g)
        }
        return Array.from(map.values()).sort((a, b) => a.position - b.position || a.category.localeCompare(b.category))
    }, [products, query])

    const chosen = (products || []).filter(p => (qty[p.id] || 0) > 0)
    const pieces = chosen.reduce((a, p) => a + qty[p.id], 0)
    const setQ = (id: string, d: number) => setQty(prev => ({ ...prev, [id]: Math.max(0, Math.min(99, (prev[id] || 0) + d)) }))

    const save = async () => {
        if (chosen.length === 0 || saving) return
        setSaving(true)
        const rows = chosen.map(p => ({
            business_id: businessId,
            cash_register_id: registerId,
            product_id: p.id,
            name_snapshot: p.name,
            price_snapshot: p.price,
            quantity: qty[p.id],
            for_name: forName.trim() || null,
            created_by: userId,
        }))
        const { error } = await supabase.from('staff_meals').insert(rows)
        setSaving(false)
        if (error) {
            toast.error('No se pudo registrar el consumo. Revisa tu conexión e intenta de nuevo.')
            return
        }
        toast.success(`Consumo del personal registrado (${pieces} ${pieces === 1 ? 'pieza' : 'piezas'})`)
        onSaved()
        onClose()
    }

    return (
        <Modal
            open={open}
            onClose={onClose}
            title="Consumo del personal"
            description="Lo que come el equipo. No cuenta como venta ni como gasto, pero sí como producto usado."
            footer={
                <>
                    <Button variant="secondary" onClick={onClose}>Cancelar</Button>
                    <Button variant="primary" onClick={save} loading={saving} disabled={pieces === 0}>
                        {pieces === 0 ? 'Elige productos' : `Registrar ${pieces} ${pieces === 1 ? 'pieza' : 'piezas'}`}
                    </Button>
                </>
            }
        >
            <div className="ui-form">
                <FormField label="¿Para quién?" htmlFor="sm-for" optional>
                    <Input id="sm-for" placeholder="Ej. Juan (cena)" value={forName} onChange={(e) => setForName(e.target.value)} autoComplete="off" />
                </FormField>
                <SearchInput value={query} onChange={setQuery} placeholder="Buscar producto…" label="Buscar producto" />

                {products === null ? (
                    <LoadingState label="Cargando productos…" inline />
                ) : groups.length === 0 ? (
                    <EmptyState compact icon="search" title="Sin resultados" description="Prueba con otro nombre." />
                ) : (
                    <div className="shift-meal-list">
                        {groups.map(g => (
                            <div key={g.category} className="shift-meal-group">
                                <div className="shift-meal-group__title">{g.category}</div>
                                {g.items.map(p => (
                                    <div key={p.id} className="shift-meal-row">
                                        <span className="shift-meal-row__name">
                                            {p.name}
                                            <span className="shift-meal-row__price">{money(p.price)}</span>
                                        </span>
                                        <QuantityControl
                                            value={qty[p.id] || 0}
                                            min={0}
                                            label={`Cantidad de ${p.name}`}
                                            onDecrement={() => setQ(p.id, -1)}
                                            onIncrement={() => setQ(p.id, 1)}
                                        />
                                    </div>
                                ))}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </Modal>
    )
}
