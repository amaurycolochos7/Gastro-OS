'use client'

// Tomar el pedido: carta a un toque y comanda con nombre, servicio y dos salidas (cobrar o guardar).
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { SearchInput } from '@/components/ui/Field'
import { money, whoOf } from '@/lib/truck/queue'
import { composeNotes, unitPrice } from '../pos/model'
import { CustomerSection } from '../pos/TicketPanel'
import type { Truck } from './useTruck'

export function Sell({ t }: { t: Truck }) {
    const { pos, addingOrder } = t
    const { orderItems, itemCount, filteredProducts, searchTerm, categories } = pos
    /** Teléfono: se ve la carta o la comanda. */
    const [ticket, setTicket] = useState(false)
    const total = pos.total
    const none = !orderItems.length

    return (
        <div className={`tk-sell${ticket ? ' show-ticket' : ''}`}>
            <section className="tk-catalog" aria-label="Carta">
                <div className="tk-catalog__search">
                    <SearchInput value={pos.productSearch} onChange={pos.setProductSearch} placeholder="Buscar producto" label="Buscar producto" inputRef={pos.searchRef}
                        onKeyDown={(e) => { if (e.key === 'Enter' && searchTerm && filteredProducts[0]) { e.preventDefault(); pos.quickAddProduct(filteredProducts[0]) } }} />
                    <Button variant="secondary" leadingIcon="mic" onClick={() => pos.setShowVoice(true)}>Dictar</Button>
                </div>
                {!searchTerm && categories.length > 0 && (
                    <div className="tk-cats" role="group" aria-label="Categorías">
                        {[{ id: '', name: 'Todo' }, ...categories].map((c) => (
                            <button key={c.id} type="button" aria-pressed={(pos.selectedCategory ?? '') === c.id} onClick={() => pos.setSelectedCategory(c.id || null)}>{c.name}</button>
                        ))}
                    </div>
                )}
                <div className="tk-catalog__scroll">
                    {filteredProducts.length === 0 && <p className="tk-hint">{searchTerm ? `Nada con «${pos.productSearch}».` : 'No hay productos aquí.'}</p>}
                    <div className="tk-grid">
                        {filteredProducts.map((p) => {
                            const n = pos.qtyInOrder.get(p.id) || 0
                            return (
                                <button key={p.id} type="button" className={`tk-product${n ? ' is-in' : ''}`} onClick={() => pos.quickAddProduct(p)}
                                    aria-label={`Agregar ${p.name}, ${money(p.price)}${n ? `, lleva ${n}` : ''}`}>
                                    <span className="tk-product__name">{p.name}</span>
                                    <span className="tk-product__price num">{money(p.price)}</span>
                                    {n > 0 && <span className="tk-product__qty num">{n}</span>}
                                </button>
                            )
                        })}
                    </div>
                </div>
                <div className="tk-phonebar">
                    <Button variant="secondary" size="xl" onClick={() => setTicket(true)}>Mi pedido ({itemCount})</Button>
                    {addingOrder
                        ? <Button variant="primary" size="xl" disabled={none} onClick={t.saveAdded}>Agregar {money(total)}</Button>
                        : <Button variant="primary" size="xl" disabled={none} onClick={() => t.startPay({ type: 'draft' })}>Cobrar {money(total)}</Button>}
                </div>
            </section>

            <section className="tk-ticket" aria-label="Comanda">
                <button type="button" className="tk-back" onClick={() => setTicket(false)}>‹ Carta</button>
                <div className="tk-ticket__head">
                    <h2>{addingOrder ? `Agregar a ${whoOf(addingOrder)}` : 'Pedido nuevo'}</h2>
                    {!none && <Button variant="plain" onClick={() => pos.setOrderItems([])}>Vaciar</Button>}
                </div>
                <div className="tk-ticket__scroll">
                    {!addingOrder && <CustomerSection pos={pos} nameFirst />}
                    {none ? <p className="tk-hint">Toca un producto de la carta.</p> : (
                        <ul className="tk-items tk-items--edit">
                            {orderItems.map((i) => (
                                <li key={i.lineId}>
                                    <button type="button" onClick={() => pos.openLineEditor(i)} aria-label={`Cambiar ${i.product.name}: cantidad, notas o quitar`}>
                                        <span className="tk-items__qty num">{i.quantity} ×</span>
                                        <span className="tk-items__name">
                                            {i.product.name}
                                            {composeNotes(i) && <span className="tk-items__note">{composeNotes(i)}</span>}
                                            {i.quantity > 1 && <span className="tk-items__each">{money(unitPrice(i))} c/u</span>}
                                        </span>
                                        <span className="tk-items__price num">{money(unitPrice(i) * i.quantity)}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <div className="tk-ticket__foot">
                    <div className="tk-sum"><span>{itemCount} {itemCount === 1 ? 'producto' : 'productos'}</span><strong className="num">{money(total)}</strong></div>
                    {addingOrder ? (
                        <Button variant="primary" size="xl" block disabled={none} onClick={t.saveAdded}>Agregar a la comanda</Button>
                    ) : (
                        <>
                            <Button variant="secondary" size="xl" block disabled={none} onClick={t.savePending}>Guardar por cobrar</Button>
                            <Button variant="primary" size="xl" block className="tk-main" disabled={none} onClick={() => t.startPay({ type: 'draft' })}>Cobrar {money(total)}</Button>
                        </>
                    )}
                </div>
            </section>
        </div>
    )
}
