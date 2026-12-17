'use client'

// Pedir un producto: cuántas, sin qué, extras y nota; se puede cambiar solo «la 2» de varias.
import { useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { money } from '@/lib/pos/queue'
import { composeNotes, emptyUnit, noteOf, parseNotes, type ItemExtra, type OrderItem, type UnitChoice } from './model'
import type { PosController } from './usePosController'

export function ItemSheet({ pos }: { pos: PosController }) {
    if (!pos.config) return null
    return <Sheet key={pos.config.lineId || pos.config.product.id} pos={pos} />
}

const describe = (u: UnitChoice) => composeNotes({ lineId: '', quantity: 1, product: { price: 0 } as OrderItem['product'], notes: noteOf(u), extras: u.extras.length ? u.extras : undefined })

function Sheet({ pos }: { pos: PosController }) {
    const config = pos.config!
    const product = config.product
    const line = pos.orderItems.find((i) => i.lineId === config.lineId)
    const ingredients = pos.ingredientsFor(product)
    // Extras del catálogo y, si el renglón traía alguno que ya no está, ese también.
    const catalog: ItemExtra[] = pos.extrasFor(product).map((e) => ({ id: e.id, name: e.name, price: e.price }))
    const extras = catalog.concat((line?.extras || []).filter((e) => !catalog.some((c) => c.id === e.id)))
    const [units, setUnits] = useState<UnitChoice[]>(() => {
        if (!line) return [emptyUnit()]
        const parsed = parseNotes(line.notes, ingredients)
        return Array.from({ length: line.quantity }, () => ({ sin: parsed.sin.slice(), extras: (line.extras || []).slice(), note: parsed.note }))
    })
    const [sel, setSel] = useState(-1)
    const n = units.length
    const picked = sel < 0 || sel >= n ? units : [units[sel]]
    const edit = (fn: (u: UnitChoice) => UnitChoice) => setUnits((list) => list.map((u, i) => (sel < 0 || sel >= n || i === sel ? fn(u) : u)))
    const has = (test: (u: UnitChoice) => boolean) => picked.every(test)
    const toggleSin = (name: string) => {
        const on = has((u) => u.sin.indexOf(name) >= 0)
        edit((u) => ({ ...u, sin: on ? u.sin.filter((x) => x !== name) : u.sin.indexOf(name) >= 0 ? u.sin : u.sin.concat(name) }))
    }
    const toggleExtra = (e: ItemExtra) => {
        const on = has((u) => u.extras.some((x) => x.id === e.id))
        edit((u) => ({ ...u, extras: on ? u.extras.filter((x) => x.id !== e.id) : u.extras.some((x) => x.id === e.id) ? u.extras : u.extras.concat(e) }))
    }
    const note = picked.every((u) => u.note === picked[0].note) ? picked[0].note : ''
    const total = units.reduce((t, u) => t + product.price + u.extras.reduce((s, e) => s + e.price, 0), 0)

    return (
        <Modal open onClose={() => pos.setConfig(null)} size="sm" title={product.name} description={`${money(product.price)} cada una`} footerStretch
            footer={(
                <>
                    {line && <Button variant="danger-tinted" size="xl" onClick={pos.removeConfigLine}>Quitar del pedido</Button>}
                    <Button variant="success" size="xl" className="pv-go" onClick={() => pos.applyConfig(units)}>{`${line ? 'Guardar' : 'Agregar'} ${n} · ${money(total)}`}</Button>
                </>
            )}>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); pos.applyConfig(units) }}>
                <div className="pv-step">
                    <span className="pv-lab">¿Cuántas?</span>
                    <Button variant="secondary" size="xl" aria-label="Restar una" disabled={n <= 1} onClick={() => { setUnits(units.slice(0, -1)); if (sel >= n - 1) setSel(-1) }}>−</Button>
                    <strong aria-live="polite">{n}</strong>
                    <Button variant="secondary" size="xl" aria-label="Sumar una" onClick={() => setUnits(units.concat(emptyUnit()))}>+</Button>
                </div>
                {n > 1 && (
                    <div role="group" aria-label="¿A cuál le cambias algo?">
                        <span className="pv-lab">¿A cuál le cambias algo?</span>
                        <div className="pv-wrap">
                            <Chip on={sel < 0} onClick={() => setSel(-1)}>A todas</Chip>
                            {units.map((u, i) => (
                                <Chip key={i} on={sel === i} onClick={() => setSel(i)}>{`La ${i + 1}${describe(u) ? ' •' : ''}`}</Chip>
                            ))}
                        </div>
                    </div>
                )}
                {ingredients.length > 0 && (
                    <div role="group" aria-label="Quitar ingredientes">
                        <span className="pv-lab">Quitar (si no tocas nada, va con todo)</span>
                        <div className="pv-wrap">
                            {ingredients.map((name) => (
                                <Chip key={name} tone="no" on={has((u) => u.sin.indexOf(name) >= 0)} onClick={() => toggleSin(name)}>{`Sin ${name.toLowerCase()}`}</Chip>
                            ))}
                        </div>
                    </div>
                )}
                {extras.length > 0 && (
                    <div role="group" aria-label="Extras">
                        <span className="pv-lab">Extras</span>
                        <div className="pv-wrap">
                            {extras.map((e) => (
                                <Chip key={e.id} tone="extra" on={has((u) => u.extras.some((x) => x.id === e.id))} onClick={() => toggleExtra(e)}>{e.price > 0 ? `${e.name} +${money(e.price)}` : e.name}</Chip>
                            ))}
                        </div>
                    </div>
                )}
                <Input aria-label="Notas para cocina" placeholder="Escribe otra indicación" autoComplete="off" value={note}
                    onChange={(e) => { const v = e.target.value; edit((u) => ({ ...u, note: v })) }} />
                {n > 1 && units.some((u) => !!describe(u)) && (
                    <ul className="pv-units">
                        {units.map((u, i) => <li key={i}><span>La {i + 1}</span><span>{describe(u) || 'Con todo'}</span></li>)}
                    </ul>
                )}
            </form>
        </Modal>
    )
}

function Chip({ on, tone, onClick, children }: { on: boolean; tone?: 'no' | 'extra'; onClick: () => void; children: string }) {
    return (
        <button type="button" className={`pv-chip${tone ? ` pv-chip--${tone}` : ''}${on ? ' is-on' : ''}`} aria-pressed={on} onClick={onClick}>
            {on && tone ? '✓ ' : ''}{children}
        </button>
    )
}
