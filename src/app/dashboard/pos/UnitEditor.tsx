'use client'

// Las unidades de un producto, ahí mismo: cuáles van «con todo», cuáles cambian, y el editor en línea.
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { money } from '@/lib/pos/queue'
import type { Product } from '@/lib/types'
import { composeNotes, unitPrice, type ItemExtra, type OrderItem, type UnitChoice } from './model'
import type { PosController } from './usePosController'

/** Cómo se lee una unidad en pantalla. Lo que se imprime y se guarda lo arma `composeNotes`, sin cambios. */
function describe(u: UnitChoice): string {
    return [
        u.sin.length ? `sin ${u.sin.join(', ').toLowerCase()}` : '',
        u.extras.length ? `con ${u.extras.map((e) => e.name).join(', ').toLowerCase()}` : '',
        u.note,
    ].filter(Boolean).join(' · ')
}

export function ProductUnits({ pos, product }: { pos: PosController; product: Product }) {
    const lines = pos.orderItems.filter((l) => l.product.id === product.id)
    const editing = pos.unit?.at === 'menu' ? lines.find((l) => l.lineId === pos.unit!.lineId) : undefined
    const plain = pos.ingredientsFor(product).length ? 'con todo' : 'normal'
    // Las unidades iguales se cuentan juntas; la que se está editando va aparte.
    const groups: { key: string; text: string; qty: number; line: OrderItem }[] = []
    for (const l of lines) {
        const qty = l === editing ? l.quantity - 1 : l.quantity
        if (qty <= 0) continue
        const key = `${unitPrice(l)}|${composeNotes(l) || ''}`
        const same = groups.find((g) => g.key === key)
        if (same) { same.qty += qty; if (!l.sent) same.line = l } else groups.push({ key, text: describe(pos.unitValue(l)) || plain, qty, line: l })
    }
    const change = (line: OrderItem) => pos.setUnit({ lineId: line.lineId, at: 'menu' })

    return (
        <div className="pv-units">
            {editing && (
                <>
                    <div className="pv-unit"><span><b>1</b> {describe(pos.unitValue(editing)) || plain}</span></div>
                    <UnitEditor key={editing.lineId} pos={pos} line={editing} />
                </>
            )}
            {groups.map((g) => (
                <div key={g.key} className="pv-unit">
                    <span><b>{g.qty}</b> {g.text}</span>
                    <Button variant="secondary" onClick={() => change(g.line)}>{g.qty > 1 ? 'Cambiar una' : 'Cambiar'}</Button>
                </div>
            ))}
        </div>
    )
}

/** Cambia una unidad: lo que NO lleva, extras y nota. Cada toque se aplica al momento. */
export function UnitEditor({ pos, line, removable }: { pos: PosController; line: OrderItem; removable?: boolean }) {
    const product = line.product
    const value = pos.unitValue(line)
    const ingredients = pos.ingredientsFor(product)
    // Extras del catálogo y, si el renglón traía alguno que ya no está, ese también.
    const catalog: ItemExtra[] = pos.extrasFor(product).map((e) => ({ id: e.id, name: e.name, price: e.price }))
    const extras = catalog.concat(value.extras.filter((e) => !catalog.some((c) => c.id === e.id)))
    const [note, setNote] = useState(value.note)
    const update = (patch: Partial<UnitChoice>) => pos.updateUnit({ ...value, note, ...patch })
    const toggleSin = (name: string) => update({ sin: value.sin.indexOf(name) >= 0 ? value.sin.filter((x) => x !== name) : value.sin.concat(name) })
    const toggleExtra = (e: ItemExtra) => update({ extras: value.extras.some((x) => x.id === e.id) ? value.extras.filter((x) => x.id !== e.id) : value.extras.concat(e) })

    return (
        <form className="pv-editor" aria-label={`Cambiar ${product.name}`} onSubmit={(e) => { e.preventDefault(); pos.setUnit(null) }}>
            {ingredients.length > 0 && (
                <div role="group" aria-label="Quitar ingredientes">
                    <span className="pv-lab">Toca lo que NO lleva</span>
                    <div className="pv-grid">
                        {ingredients.map((name) => {
                            const off = value.sin.indexOf(name) >= 0
                            return <button key={name} type="button" className={`pv-opt${off ? ' is-off' : ''}`} aria-pressed={off} onClick={() => toggleSin(name)}>{name}</button>
                        })}
                    </div>
                </div>
            )}
            {extras.length > 0 && (
                <div role="group" aria-label="Extras">
                    <span className="pv-lab">Extras</span>
                    <div className="pv-grid">
                        {extras.map((e) => {
                            const on = value.extras.some((x) => x.id === e.id)
                            return (
                                <button key={e.id} type="button" className={`pv-opt${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggleExtra(e)}>
                                    {e.name}{e.price > 0 && <small>+{money(e.price)}</small>}
                                </button>
                            )
                        })}
                    </div>
                </div>
            )}
            <Input aria-label="Notas para cocina" placeholder="Nota (opcional)" autoComplete="off" value={note}
                onChange={(e) => { setNote(e.target.value); update({ note: e.target.value }) }} />
            <Button type="submit" variant="primary" size="lg" block>Listo</Button>
            {removable && <Button variant="danger-tinted" size="lg" block onClick={pos.removeUnit}>{line.quantity > 1 ? 'Quitar una' : 'Quitar del pedido'}</Button>}
        </form>
    )
}
