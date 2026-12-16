'use client'

import { Icon } from '@/components/ui/Icon'
import { SearchInput } from '@/components/ui/Field'
import { EmptyState } from '@/components/ui/Feedback'
import { Button } from '@/components/ui/Button'
import { Chips } from '@/components/ui/Data'
import { ProductTile } from './ProductTile'
import type { PosController } from './usePosController'

/** Catálogo: búsqueda, categorías y productos a un toque. En teléfono, además, el cobro a la mano. */
export function CatalogPanel({ pos }: { pos: PosController }) {
    const { products, filteredProducts, searchTerm, itemCount, editingOrderId } = pos
    return (
        <div className={`pos-products till-catalog${pos.mobileTab === 'catalog' ? ' pos-tab-active' : ''}`}>
            <div className="pos-catalog-head">
                <div className="till-search">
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
                    {!editingOrderId && (
                        <Button variant="tinted" leadingIcon="mic" onClick={() => pos.setShowVoice(true)} aria-label="Dictar pedido" title="Dictar pedido">Dictar</Button>
                    )}
                </div>
                {!searchTerm && pos.categories.length > 0 && (
                    <Chips label="Categorías" value={pos.selectedCategory ?? ''} onChange={(v) => pos.setSelectedCategory(v || null)}
                        options={[{ value: '', label: 'Todo', count: products.length },
                            ...pos.categories.map((c) => ({ value: c.id, label: c.name, count: products.filter((p) => p.category_id === c.id).length }))]} />
                )}
                {searchTerm && (
                    <div className="pos-search-meta" aria-live="polite">
                        {filteredProducts.length === 0 ? 'Sin resultados' : `${filteredProducts.length} ${filteredProducts.length === 1 ? 'producto' : 'productos'} · Enter agrega el primero`}
                    </div>
                )}
            </div>
            <div className="pos-products-scroll">
                {products.length === 0 ? (
                    <EmptyState compact icon="book" title="Aún no hay productos" description="Agrega productos en Menú para empezar a vender." />
                ) : filteredProducts.length === 0 ? (
                    <EmptyState compact icon="search" title={searchTerm ? 'Sin coincidencias' : 'Categoría vacía'}
                        description={searchTerm ? `No hay productos que coincidan con “${pos.productSearch}”.` : 'No hay productos en esta categoría.'} />
                ) : (
                    <div className="pos-product-grid">
                        {filteredProducts.map((p) => (
                            <ProductTile key={p.id} product={p} inOrder={pos.qtyInOrder.get(p.id) || 0} onAdd={pos.quickAddProduct} onMore={pos.openCustomizeModal} />
                        ))}
                    </div>
                )}
            </div>
            {/* Teléfono: ver la orden o cobrar sin cambiar de pestaña */}
            {(itemCount > 0 || editingOrderId) && (
                <div className="till-cartbar">
                    <Button variant="secondary" size="lg" className="till-cartbar__view" onClick={() => pos.setMobileTab('builder')}>
                        <span className="till-count" aria-hidden="true">{itemCount}</span>
                        <span>{editingOrderId ? `Ver ${pos.editingOrderLabel}` : 'Ver orden'}</span>
                        <Icon name="chevronRight" size={18} />
                    </Button>
                    {!editingOrderId && (
                        <Button variant="primary" size="lg" className="till-cartbar__pay" onClick={pos.openPayment}>Cobrar ${pos.total.toFixed(2)}</Button>
                    )}
                </div>
            )}
        </div>
    )
}
