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
        <div className={`sv-product${inOrder ? ' is-in-order' : ''}`}>
            <button
                type="button"
                className="sv-product__main"
                onClick={() => onAdd(product)}
                aria-label={`Agregar ${product.name}, $${product.price.toFixed(2)}${inOrder ? `, ${inOrder} en la orden` : ''}`}
            >
                <span className="sv-product__name">{product.name}</span>
                <span className="sv-product__price">${product.price.toFixed(2)}</span>
            </button>
            {inOrder > 0 && <span className="sv-product__qty" aria-hidden="true">{inOrder}</span>}
            <button
                type="button"
                className="sv-product__more"
                onClick={() => onMore(product)}
                aria-label={`Cantidad y notas para ${product.name}`}
                title="Cantidad, extras y notas"
            >
                <Icon name="edit" size={18} />
            </button>
        </div>
    )
})
