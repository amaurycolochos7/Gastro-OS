'use client'

import { Icon } from '@/components/ui/Icon'
import { SearchInput } from '@/components/ui/Field'
import { EmptyState } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Chips } from '@/components/ui/Data'
import { money } from '@/lib/pos/queue'
import { ProductTile } from './ProductTile'
import type { PosController } from './usePosController'

/** Catálogo: búsqueda, categorías y productos a un toque. */
export function CatalogPanel({ pos }: { pos: PosController }) {
    const { products, filteredProducts, searchTerm, itemCount, editing } = pos
    return (
        <section className="sv-catalog" aria-label="Productos">
            <div className="sv-catalog__head">
                <div className="sv-search">
                    <SearchInput value={pos.productSearch} onChange={pos.setProductSearch} placeholder="Buscar producto" label="Buscar producto" inputRef={pos.searchRef}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && searchTerm && filteredProducts.length > 0) {
                                e.preventDefault()
                                pos.quickAddProduct(filteredProducts[0])
                            } else if (e.key === 'Escape') {
                                if (pos.productSearch) pos.setProductSearch('')
                                else (e.target as HTMLInputElement).blur()
                            }
                        }} />
                    {!editing && <Button variant="secondary" leadingIcon="mic" onClick={() => pos.setShowVoice(true)} aria-label="Dictar pedido" title="Dictar pedido">Dictar</Button>}
                </div>
                {!searchTerm && pos.categories.length > 0 && (
                    <Chips label="Categorías" value={pos.selectedCategory ?? ''} onChange={(v) => pos.setSelectedCategory(v || null)}
                        options={[{ value: '', label: 'Todo' }, ...pos.categories.map((c) => ({ value: c.id, label: c.name }))]} />
                )}
                {searchTerm && (
                    <p className="sv-muted" aria-live="polite">
                        {filteredProducts.length === 0 ? 'Sin resultados' : `${filteredProducts.length} ${filteredProducts.length === 1 ? 'producto' : 'productos'} · Enter agrega el primero`}
                    </p>
                )}
            </div>
            <div className="sv-catalog__scroll">
                {products.length === 0 ? (
                    <EmptyState compact icon="book" title="Aún no hay productos" description="Agrega productos en Menú para empezar a vender." />
                ) : filteredProducts.length === 0 ? (
                    <EmptyState compact icon="search" title={searchTerm ? 'Sin coincidencias' : 'Categoría vacía'}
                        description={searchTerm ? `No hay productos que coincidan con “${pos.productSearch}”.` : 'No hay productos en esta categoría.'} />
                ) : (
                    <div className="sv-products">
                        {filteredProducts.map((p) => (
                            <ProductTile key={p.id} product={p} inOrder={pos.qtyInOrder.get(p.id) || 0} onAdd={pos.quickAddProduct} onMore={pos.openCustomizeModal} />
                        ))}
                    </div>
                )}
            </div>
            {/* Teléfono: un solo botón para ir al pedido */}
            {(itemCount > 0 || editing) && (
                <div className="sv-cartbar">
                    <Button variant="primary" size="xl" block onClick={() => pos.setMobileTab('builder')}>
                        <span>{editing ? `Ver ${editing.label}` : 'Ver pedido'} ({itemCount}) · {money(pos.total)}</span>
                        <Icon name="chevronRight" size={20} />
                    </Button>
                </div>
            )}
        </section>
    )
}
