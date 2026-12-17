'use client'

import { Icon } from '@/components/ui/Icon'
import { SearchInput } from '@/components/ui/Field'
import { EmptyState } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import type { Product } from '@/lib/types'
import { ProductUnits } from './UnitEditor'
import type { PosController } from './usePosController'

/** La carta: listas compactas por categoría. Tocar un producto agrega uno y despliega sus unidades ahí mismo. */
export function MenuPanel({ pos }: { pos: PosController }) {
    const { products, filteredProducts, searchTerm, editing } = pos
    const known = new Set(pos.categories.map((c) => c.id))
    const groups = pos.categories
        .map((c) => ({ id: c.id, name: c.name, items: filteredProducts.filter((p) => p.category_id === c.id) }))
        .concat({ id: 'other', name: 'Otros', items: filteredProducts.filter((p) => !p.category_id || !known.has(p.category_id)) })
        .filter((g) => g.items.length > 0)

    return (
        <section className="pv-menu" aria-label="Carta">
            <div className="pv-tools">
                <SearchInput value={pos.productSearch} onChange={pos.setProductSearch} placeholder="Buscar producto" label="Buscar producto" inputRef={pos.searchRef}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && searchTerm && filteredProducts.length > 0) {
                            e.preventDefault()
                            pos.pickProduct(filteredProducts[0])
                        } else if (e.key === 'Escape') {
                            if (pos.productSearch) pos.setProductSearch('')
                            else (e.target as HTMLInputElement).blur()
                        }
                    }} />
                {!editing && <Button variant="secondary" size="lg" leadingIcon="mic" onClick={() => pos.setShowVoice(true)} aria-label="Dictar pedido">Dictar</Button>}
            </div>
            <div className="pv-scroll">
                {products.length === 0 ? (
                    <EmptyState compact icon="bowl" title="No hay productos" description="Agrega productos en Menú."
                        actions={<Button variant="secondary" leadingIcon="refresh" onClick={() => pos.loadData()}>Actualizar</Button>} />
                ) : groups.length === 0 ? (
                    <EmptyState compact icon="search" title="Sin resultados" description="Ningún producto coincide." />
                ) : groups.map((g) => (
                    <div key={g.id}>
                        <h2 className="pv-group">{g.name}</h2>
                        <div className="pv-items">
                            {g.items.map((p) => <Item key={p.id} pos={pos} p={p} />)}
                        </div>
                    </div>
                ))}
            </div>
        </section>
    )
}

function Item({ pos, p }: { pos: PosController; p: Product }) {
    const qty = pos.qtyInOrder.get(p.id) || 0
    // Sin ingredientes ni extras no hay nada que cambiar: solo la cantidad.
    const hasOptions = pos.ingredientsFor(p).length > 0 || pos.extrasFor(p).length > 0
    return (
        <div className={`pv-prod${qty ? ' is-in' : ''}`}>
            <div className="pv-prod__row">
                <button type="button" className="pv-item" onClick={() => pos.pickProduct(p)}
                    aria-label={`Agregar ${p.name}, $${p.price.toFixed(2)}${qty ? `, ${qty} en el pedido` : ''}`}>
                    {qty > 0 && <span className="pv-item__qty" aria-hidden="true">{qty}</span>}
                    <span className="pv-item__name">{p.name}</span>
                    <span className="pv-item__price">${p.price.toFixed(2)}</span>
                    {!qty && <Icon name="plus" size={20} />}
                </button>
                {qty > 0 && <button type="button" className="pv-less" aria-label={`Quitar una ${p.name}`} onClick={() => pos.lessProduct(p)}>−</button>}
            </div>
            {hasOptions && qty > 0 && pos.openProduct === p.id && <ProductUnits pos={pos} product={p} />}
        </div>
    )
}
