'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Product, InventoryItem, ProductRecipe } from '@/lib/types'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Page, PageHeader } from '@/components/ui/Page'
import { Button, ButtonLink, IconButton } from '@/components/ui/Button'
import { Card, CardHeader, ListGroup, ListRow } from '@/components/ui/Data'
import { FormField, Input, Select } from '@/components/ui/Field'
import { EmptyState, InlineAlert, LoadingState } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'

interface RecipeIngredient extends ProductRecipe {
    inventory_item: InventoryItem
}

/** Cantidad editable: se guarda al salir del campo o con Enter (antes se guardaba en cada tecla). */
function QuantityField({ value, unit, onCommit, label }: { value: number; unit: string; onCommit: (n: number) => void; label: string }) {
    const [draft, setDraft] = useState(String(value))
    const [prev, setPrev] = useState(value)
    if (prev !== value) {
        setPrev(value)
        setDraft(String(value))
    }
    const commit = () => {
        const n = parseFloat(draft)
        if (!isNaN(n) && n > 0 && n !== value) onCommit(n)
        else setDraft(String(value))
    }
    return (
        <span className="recipe-qty">
            <Input
                type="number"
                inputMode="decimal"
                min="0.001"
                step="0.001"
                aria-label={label}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            />
            <span className="recipe-qty__unit">{unit}</span>
        </span>
    )
}

export default function RecipesPage() {
    const searchParams = useSearchParams()
    const productId = searchParams.get('product')

    const { businessId, loading: businessLoading } = useBusiness()
    const toast = useToast()
    const [products, setProducts] = useState<Product[]>([])
    const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([])
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
    const [recipe, setRecipe] = useState<RecipeIngredient[]>([])
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)

    // Modal para agregar ingrediente
    const [showAddModal, setShowAddModal] = useState(false)
    const [newIngredient, setNewIngredient] = useState({ itemId: '', quantity: '' })

    const supabase = createClient()

    const loadData = useCallback(async () => {
        if (!businessId) return

        // Productos con receta habilitada + artículos de inventario (en paralelo)
        const [{ data: productsData }, { data: itemsData }] = await Promise.all([
            supabase
                .from('products')
                .select('*')
                .eq('business_id', businessId)
                .eq('has_recipe', true)
                .is('deleted_at', null)
                .order('name'),
            supabase
                .from('inventory_items')
                .select('*')
                .eq('business_id', businessId)
                .eq('active', true)
                .is('deleted_at', null)
                .order('name'),
        ])

        setProducts(productsData || [])
        setInventoryItems(itemsData || [])

        // Si hay producto en URL, seleccionarlo
        if (productId && productsData) {
            const product = productsData.find(p => p.id === productId)
            if (product) {
                setSelectedProduct(product)
            }
        }

        setLoading(false)
    }, [businessId, productId, supabase])

    const loadRecipe = useCallback(async (product: Product) => {
        if (!businessId) return

        const { data } = await supabase
            .from('product_recipes')
            .select('*, inventory_item:inventory_items(*)')
            .eq('product_id', product.id)
            .eq('business_id', businessId)

        setRecipe((data as RecipeIngredient[]) || [])
    }, [businessId, supabase])

    useEffect(() => {
        if (!businessLoading && businessId) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
            loadData()
        }
    }, [businessLoading, businessId, loadData])

    useEffect(() => {
        if (selectedProduct) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- carga de la receta seleccionada
            loadRecipe(selectedProduct)
        } else {
            setRecipe([])
        }
    }, [selectedProduct, loadRecipe])

    const handleAddIngredient = async () => {
        if (!selectedProduct || !businessId || !newIngredient.itemId || !newIngredient.quantity) return

        setSaving(true)

        const { error } = await supabase
            .from('product_recipes')
            .insert({
                business_id: businessId,
                product_id: selectedProduct.id,
                inventory_item_id: newIngredient.itemId,
                quantity: parseFloat(newIngredient.quantity)
            })

        if (!error) {
            await loadRecipe(selectedProduct)
            setShowAddModal(false)
            setNewIngredient({ itemId: '', quantity: '' })
        } else {
            toast.error('No se pudo agregar el ingrediente.')
        }

        setSaving(false)
    }

    const handleRemoveIngredient = async (recipeId: string) => {
        if (!selectedProduct) return

        const { error } = await supabase
            .from('product_recipes')
            .delete()
            .eq('id', recipeId)

        if (error) toast.error('No se pudo quitar el ingrediente.')
        await loadRecipe(selectedProduct)
    }

    const handleUpdateQuantity = async (recipeId: string, newQuantity: number) => {
        if (!selectedProduct || newQuantity <= 0) return

        const { error } = await supabase
            .from('product_recipes')
            .update({ quantity: newQuantity })
            .eq('id', recipeId)

        if (error) toast.error('No se pudo actualizar la cantidad.')
        await loadRecipe(selectedProduct)
    }

    // Items de inventario que aún no están en la receta
    const availableItems = inventoryItems.filter(
        item => !recipe.some(r => r.inventory_item_id === item.id)
    )

    const header = (
        <PageHeader
            title="Recetas"
            subtitle="Ingredientes por producto"
            back={{ href: '/dashboard/menu', label: 'Menú' }}
        />
    )

    if (businessLoading || loading) {
        return <Page>{header}<LoadingState label="Cargando recetas…" /></Page>
    }

    return (
        <Page>
            {header}

            <div style={{ marginBottom: 'var(--space-6)' }}>
                <InlineAlert tone="info">
                    Las recetas son de referencia. El descuento de inventario al cobrar se configura en el Menú, con el artículo vinculado a cada producto.
                </InlineAlert>
            </div>

            {products.length === 0 ? (
                <EmptyState
                    icon="flask"
                    title="No hay productos con receta"
                    description="Ningún producto de tu menú tiene recetas habilitadas todavía."
                    actions={<ButtonLink href="/dashboard/menu" variant="secondary">Ir al Menú</ButtonLink>}
                />
            ) : (
                <div className="recipes-split">
                    <ListGroup>
                        {products.map(product => (
                            <ListRow
                                key={product.id}
                                onClick={() => setSelectedProduct(product)}
                                className={selectedProduct?.id === product.id ? 'is-selected' : undefined}
                                title={product.name}
                                value={`$${product.price.toFixed(2)}`}
                                chevron
                            />
                        ))}
                    </ListGroup>

                    <Card>
                        {selectedProduct ? (
                            <>
                                <CardHeader
                                    title={selectedProduct.name}
                                    actions={
                                        <Button variant="tinted" size="sm" leadingIcon="plus" onClick={() => setShowAddModal(true)} disabled={availableItems.length === 0}>
                                            Ingrediente
                                        </Button>
                                    }
                                />
                                {recipe.length === 0 ? (
                                    <EmptyState
                                        compact
                                        icon="flask"
                                        title="Sin ingredientes"
                                        description={availableItems.length === 0 ? 'Primero da de alta artículos en Inventario.' : 'Agrega el primer ingrediente de este producto.'}
                                    />
                                ) : (
                                    <div className="recipe-ingredients">
                                        {recipe.map(item => (
                                            <div key={item.id} className="recipe-ingredient">
                                                <span className="recipe-ingredient__name">{item.inventory_item?.name || 'Artículo eliminado'}</span>
                                                <QuantityField
                                                    value={item.quantity}
                                                    unit={item.inventory_item?.unit || 'pz'}
                                                    label={`Cantidad de ${item.inventory_item?.name || 'ingrediente'}`}
                                                    onCommit={(n) => handleUpdateQuantity(item.id, n)}
                                                />
                                                <IconButton icon="trash" variant="plain" className="is-danger" label={`Quitar ${item.inventory_item?.name || 'ingrediente'}`} onClick={() => handleRemoveIngredient(item.id)} />
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </>
                        ) : (
                            <EmptyState compact icon="list" title="Selecciona un producto" description="Elige un producto de la lista para ver o editar su receta." />
                        )}
                    </Card>
                </div>
            )}

            <Modal
                open={showAddModal}
                onClose={() => setShowAddModal(false)}
                title="Agregar ingrediente"
                description={selectedProduct?.name}
                size="sm"
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setShowAddModal(false)}>Cancelar</Button>
                        <Button variant="primary" onClick={handleAddIngredient} loading={saving} disabled={!newIngredient.itemId || !newIngredient.quantity}>
                            Agregar
                        </Button>
                    </>
                }
            >
                <div className="ui-form">
                    <FormField label="Ingrediente" htmlFor="recipe-item">
                        <Select
                            id="recipe-item"
                            value={newIngredient.itemId}
                            onChange={(e) => setNewIngredient(prev => ({ ...prev, itemId: e.target.value }))}
                            data-autofocus
                        >
                            <option value="">Selecciona un ingrediente</option>
                            {availableItems.map(item => (
                                <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>
                            ))}
                        </Select>
                    </FormField>
                    <FormField
                        label="Cantidad por unidad de producto"
                        htmlFor="recipe-qty"
                        hint={newIngredient.itemId ? `Unidad: ${inventoryItems.find(i => i.id === newIngredient.itemId)?.unit || 'pz'}` : undefined}
                    >
                        <Input
                            id="recipe-qty"
                            type="number"
                            inputMode="decimal"
                            placeholder="Ej. 0.250"
                            value={newIngredient.quantity}
                            min="0.001"
                            step="0.001"
                            onChange={(e) => setNewIngredient(prev => ({ ...prev, quantity: e.target.value }))}
                        />
                    </FormField>
                </div>
            </Modal>
        </Page>
    )
}
