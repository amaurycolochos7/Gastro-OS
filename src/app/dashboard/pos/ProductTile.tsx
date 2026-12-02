'use client'

import { memo } from 'react'
import { Icon } from '@/components/ui/Icon'
import type { Product } from '@/lib/types'

/** Producto del catálogo. Memoizado: solo se redibuja si cambia el producto o su cantidad en la orden. */
export const ProductTile = memo(function ProductTile({ product, inOrder, onAdd, onMore }: {
    product: Product
    inOrder: number
    onAdd: (p: Product) => void
    onMore: (p: Product) => void
}) {
    return (
        <div className={`pos-product-tile${inOrder ? ' is-in-order' : ''}`}>
            <button
                type="button"
                className="pos-product-tile__main"
                onClick={() => onAdd(product)}
                aria-label={`Agregar ${product.name}, $${product.price.toFixed(2)}${inOrder ? `, ${inOrder} en la orden` : ''}`}
            >
                <span className="pos-product-tile__name">{product.name}</span>
                <span className="pos-product-tile__price">${product.price.toFixed(2)}</span>
            </button>
            {inOrder > 0 && <span className="pos-product-tile__qty" aria-hidden="true">{inOrder}</span>}
            <button
                type="button"
                className="pos-product-tile__more"
                onClick={() => onMore(product)}
                aria-label={`Cantidad y notas para ${product.name}`}
                title="Cantidad y notas"
            >
                <Icon name="edit" size={16} />
            </button>
        </div>
    )
})
