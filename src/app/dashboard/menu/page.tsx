'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Product, Category, InventoryItem, ProductExtra } from '@/lib/types'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { checkLimit, LimitResult } from '@/lib/limits'
import { LimitReachedModal } from '@/components/LimitReachedModal'
import { Page, PageHeader } from '@/components/ui/Page'
import { Button, ButtonLink, IconButton } from '@/components/ui/Button'
import { Chips, ListGroup, Toolbar, Avatar } from '@/components/ui/Data'
import { FormField, Input, Select, SearchInput, CurrencyInput, normalizeSearch } from '@/components/ui/Field'
import { Badge, EmptyState, LoadingState, InlineAlert } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'
import { canSee, navItemFor } from '@/lib/navigation'

export default function MenuPage() {
    const { businessId, role, permissionOverrides, loading: businessLoading } = useBusiness()
    const { confirm, alert } = useDialog()
    const toast = useToast()
    const [categories, setCategories] = useState<Category[]>([])
    const [products, setProducts] = useState<Product[]>([])
    const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([])
    const [extras, setExtras] = useState<ProductExtra[]>([])
    const [extrasCategory, setExtrasCategory] = useState<Category | null>(null)
    const [extraName, setExtraName] = useState('')
    const [extraPrice, setExtraPrice] = useState('')
    const [savingExtra, setSavingExtra] = useState(false)
    const [loading, setLoading] = useState(true)
    const [selectedCategory, setSelectedCategory] = useState<string>('all')
    const [search, setSearch] = useState('')

    // Form states
    const [showProductModal, setShowProductModal] = useState(false)
    const [showCategoryModal, setShowCategoryModal] = useState(false)
    const [editingProduct, setEditingProduct] = useState<Product | null>(null)
    const [productName, setProductName] = useState('')
    const [productPrice, setProductPrice] = useState('')
    const [productCategory, setProductCategory] = useState('')
    const [productInventoryItemId, setProductInventoryItemId] = useState('')
    const [savingProduct, setSavingProduct] = useState(false)
    const [categoryName, setCategoryName] = useState('')
    const [savingCategory, setSavingCategory] = useState(false)
    const [showInlineCategoryInput, setShowInlineCategoryInput] = useState(false)
    const [inlineCategoryName, setInlineCategoryName] = useState('')
    const [savingInlineCategory, setSavingInlineCategory] = useState(false)

    const supabase = createClient()

    const loadData = useCallback(async () => {
        if (!businessId) return

        setLoading(true)

        const [catsResult, prodsResult, invResult, extrasResult] = await Promise.all([
            supabase
                .from('categories')
                .select('*')
                .eq('business_id', businessId)
                .order('position'),
            supabase
                .from('products')
                .select('*')
                .eq('business_id', businessId)
                .is('deleted_at', null)
                .order('name'),
            supabase
                .from('inventory_items')
                .select('*')
                .eq('business_id', businessId)
                .eq('active', true)
                .is('deleted_at', null)
                .order('name'),
            supabase
                .from('product_extras')
                .select('*')
                .eq('business_id', businessId)
                .is('deleted_at', null)
                .order('position')
        ])

        setCategories(catsResult.data || [])
        setProducts(prodsResult.data || [])
        setInventoryItems(invResult.data || [])
        setExtras(extrasResult.error ? [] : ((extrasResult.data || []) as ProductExtra[]).map(x => ({ ...x, price: Number(x.price) })))
        setLoading(false)
    }, [businessId, supabase])

    useEffect(() => {
        if (!businessLoading && businessId) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
            loadData()
        }
    }, [businessLoading, businessId, loadData])

    // Estado para modal de límite
    const [limitInfo, setLimitInfo] = useState<LimitResult | null>(null)
    const [showLimitModal, setShowLimitModal] = useState(false)

    const handleSaveProduct = async () => {
        if (!productName || !productPrice || !businessId) return
        if (categories.length === 0) return
        setSavingProduct(true)

        // Check product limit only when creating (not editing)
        if (!editingProduct) {
            const result = await checkLimit(supabase, businessId, 'products')
            if (!result.allowed) {
                setSavingProduct(false)
                setLimitInfo(result)
                setShowLimitModal(true)
                return
            }
        }

        if (editingProduct) {
            const { error } = await supabase
                .from('products')
                .update({
                    name: productName,
                    price: parseFloat(productPrice),
                    category_id: productCategory || null,
                    inventory_item_id: productInventoryItemId || null,
                })
                .eq('id', editingProduct.id)
            if (error) {
                console.error('[Menu] Error al actualizar producto:', error)
                setSavingProduct(false)
                toast.error('No se pudo guardar el producto. Revisa tu conexión e inténtalo de nuevo.')
                return
            }
            toast.success('Producto actualizado')
        } else {
            const { error } = await supabase
                .from('products')
                .insert({
                    business_id: businessId,
                    name: productName,
                    price: parseFloat(productPrice),
                    category_id: productCategory || null,
                    inventory_item_id: productInventoryItemId || null,
                    active: true,
                })
            if (error) {
                console.error('[Menu] Error al crear producto:', error)
                setSavingProduct(false)
                toast.error('No se pudo crear el producto. Revisa tu conexión e inténtalo de nuevo.')
                return
            }
            toast.success('Producto creado')
        }

        setSavingProduct(false)
        resetProductForm()
        loadData()
    }

    const handleDeleteProduct = async (id: string, name: string) => {
        const confirmed = await confirm({
            title: 'Eliminar producto',
            message: `"${name}" dejará de aparecer en el punto de venta. Las ventas anteriores no se modifican.`,
            confirmText: 'Eliminar',
            variant: 'danger'
        })

        if (!confirmed) return

        const { error } = await supabase
            .from('products')
            .update({ deleted_at: new Date().toISOString(), active: false })
            .eq('id', id)

        if (error) toast.error('No se pudo eliminar el producto.')
        else toast.success('Producto eliminado')
        loadData()
    }

    const handleSaveCategory = async () => {
        if (!categoryName || !businessId) return
        setSavingCategory(true)

        const { error } = await supabase
            .from('categories')
            .insert({
                business_id: businessId,
                name: categoryName,
                position: categories.length,
            })

        setSavingCategory(false)
        if (error) {
            toast.error('No se pudo crear la categoría.')
            return
        }
        setCategoryName('')
        toast.success('Categoría creada')
        loadData()
    }

    const handleCreateInlineCategory = async () => {
        if (!inlineCategoryName.trim() || !businessId) return
        setSavingInlineCategory(true)
        const { data, error } = await supabase
            .from('categories')
            .insert({
                business_id: businessId,
                name: inlineCategoryName.trim(),
                position: categories.length,
            })
            .select()
            .single()
        setSavingInlineCategory(false)
        if (error || !data) {
            console.error('[Menu] Error al crear categoría:', error)
            toast.error('No se pudo crear la categoría.')
            return
        }
        setCategories(prev => [...prev, data])
        setProductCategory(data.id)
        setInlineCategoryName('')
        setShowInlineCategoryInput(false)
    }

    const handleDeleteCategory = async (id: string, name: string) => {
        const productsInCategory = products.filter(p => p.category_id === id)

        if (productsInCategory.length > 0) {
            await alert({
                title: 'No se puede eliminar',
                message: `La categoría "${name}" tiene ${productsInCategory.length} ${productsInCategory.length === 1 ? 'producto' : 'productos'}. Muévelos a otra categoría o elimínalos primero.`,
                variant: 'warning'
            })
            return
        }

        const confirmed = await confirm({
            title: 'Eliminar categoría',
            message: `¿Eliminar la categoría "${name}"?`,
            confirmText: 'Eliminar',
            variant: 'danger'
        })

        if (!confirmed) return

        const { error } = await supabase
            .from('categories')
            .delete()
            .eq('id', id)

        if (error) toast.error('No se pudo eliminar la categoría.')
        if (selectedCategory === id) setSelectedCategory('all')
        loadData()
    }

    const extrasOf = (categoryId: string) => extras.filter(e => e.category_id === categoryId)

    const handleAddExtra = async () => {
        const name = extraName.trim()
        if (!name || !businessId || !extrasCategory) return
        const price = extraPrice.trim() === '' ? 0 : parseFloat(extraPrice)
        if (!Number.isFinite(price) || price < 0) { toast.error('El precio del extra no es válido.'); return }
        setSavingExtra(true)
        const { error } = await supabase.from('product_extras').insert({
            business_id: businessId, category_id: extrasCategory.id, name, price,
            position: extrasOf(extrasCategory.id).length,
        })
        setSavingExtra(false)
        if (error) {
            console.error('[Menu] Error al crear extra:', error)
            toast.error('No se pudo guardar el extra. Revisa tu conexión e inténtalo de nuevo.')
            return
        }
        setExtraName(''); setExtraPrice('')
        toast.success('Extra agregado')
        loadData()
    }

    const handleDeleteExtra = async (extra: ProductExtra) => {
        const confirmed = await confirm({
            title: 'Quitar extra',
            message: `"${extra.name}" dejará de ofrecerse en el punto de venta. Las ventas anteriores no se modifican.`,
            confirmText: 'Quitar',
            variant: 'danger',
        })
        if (!confirmed) return
        const { error } = await supabase.from('product_extras')
            .update({ deleted_at: new Date().toISOString(), active: false }).eq('id', extra.id)
        if (error) toast.error('No se pudo quitar el extra.')
        else toast.success('Extra quitado')
        loadData()
    }

    const resetProductForm = () => {
        setProductName('')
        setProductPrice('')
        setProductCategory('')
        setProductInventoryItemId('')
        setEditingProduct(null)
        setShowProductModal(false)
        setShowInlineCategoryInput(false)
        setInlineCategoryName('')
    }

    const openNewProduct = () => {
        resetProductForm()
        // Si hay un filtro de categoría activo, se propone esa categoría.
        if (selectedCategory !== 'all' && selectedCategory !== 'none') setProductCategory(selectedCategory)
        setShowProductModal(true)
    }

    const openEditProduct = (product: Product) => {
        setEditingProduct(product)
        setProductName(product.name)
        setProductPrice(product.price.toString())
        setProductCategory(product.category_id || '')
        setProductInventoryItemId(product.inventory_item_id || '')
        setShowProductModal(true)
    }

    const getProductCount = (categoryId: string) => products.filter(p => p.category_id === categoryId).length
    const uncategorizedProducts = products.filter(p => !p.category_id)

    const term = normalizeSearch(search.trim())
    const visibleProducts = products.filter(p => {
        if (selectedCategory === 'none' && p.category_id) return false
        if (selectedCategory !== 'all' && selectedCategory !== 'none' && p.category_id !== selectedCategory) return false
        return !term || normalizeSearch(p.name).includes(term)
    })

    const recipesItem = navItemFor('/dashboard/menu/recipes')
    const canSeeRecipes = !!(role && recipesItem && canSee(recipesItem, { role, kitchenEnabled: true, overrides: permissionOverrides }))

    if (businessLoading || loading) {
        return <Page><PageHeader title="Menú" /><LoadingState label="Cargando menú…" /></Page>
    }

    const chipOptions = [
        { value: 'all', label: 'Todos', count: products.length },
        ...categories.map(c => ({ value: c.id, label: c.name, count: getProductCount(c.id) })),
        ...(uncategorizedProducts.length > 0 ? [{ value: 'none', label: 'Sin categoría', count: uncategorizedProducts.length }] : []),
    ]

    return (
        <Page>
            <PageHeader
                title="Menú"
                subtitle={`${products.length} ${products.length === 1 ? 'producto' : 'productos'} · ${categories.length} ${categories.length === 1 ? 'categoría' : 'categorías'}`}
                actions={
                    <>
                        {canSeeRecipes && <ButtonLink href="/dashboard/menu/recipes" variant="plain" leadingIcon="flask">Recetas</ButtonLink>}
                        <Button variant="secondary" leadingIcon="tag" onClick={() => setShowCategoryModal(true)}>Categorías</Button>
                        <Button variant="primary" leadingIcon="plus" onClick={openNewProduct}>Producto</Button>
                    </>
                }
            />

            {products.length > 0 && (
                <>
                    <Toolbar>
                        <SearchInput className="ui-toolbar__search" value={search} onChange={setSearch} placeholder="Buscar producto" label="Buscar producto" />
                    </Toolbar>
                    {chipOptions.length > 1 && (
                        <Chips label="Filtrar por categoría" value={selectedCategory} onChange={setSelectedCategory} options={chipOptions} />
                    )}
                </>
            )}

            {products.length === 0 ? (
                <EmptyState
                    icon="book"
                    title="Tu menú está vacío"
                    description={categories.length === 0
                        ? 'Empieza creando una categoría (por ejemplo, Tacos o Bebidas) y después agrega tus productos.'
                        : 'Agrega tu primer producto para venderlo en el punto de venta.'}
                    actions={categories.length === 0
                        ? <Button variant="primary" leadingIcon="tag" onClick={() => setShowCategoryModal(true)}>Crear categoría</Button>
                        : <Button variant="primary" leadingIcon="plus" onClick={openNewProduct}>Agregar producto</Button>}
                />
            ) : visibleProducts.length === 0 ? (
                <EmptyState
                    icon="search"
                    title="Sin resultados"
                    description={term ? `No hay productos que coincidan con "${search.trim()}".` : 'No hay productos en esta categoría.'}
                    actions={<Button variant="secondary" onClick={() => { setSearch(''); setSelectedCategory('all') }}>Ver todos</Button>}
                />
            ) : (
                <ListGroup>
                    {visibleProducts.map(product => {
                        const category = categories.find(c => c.id === product.category_id)
                        const inv = product.inventory_item_id ? inventoryItems.find(i => i.id === product.inventory_item_id) : undefined
                        return (
                            <div key={product.id} className={`ui-row menu-row${!product.active ? ' is-inactive' : ''}`}>
                                <span className="ui-row__icon"><Avatar name={product.name} size="sm" square /></span>
                                <button type="button" className="ui-row__main menu-row__main" onClick={() => openEditProduct(product)}>
                                    <span className="ui-row__title" style={{ display: 'block' }}>{product.name}</span>
                                    <span className="ui-row__subtitle menu-row__meta">
                                        <span>{category ? category.name : 'Sin categoría'}</span>
                                        {product.inventory_item_id && (
                                            <Badge tone="outline">Inventario {inv?.track_mode === 'auto' ? 'automático' : 'manual'}</Badge>
                                        )}
                                        {!product.active && <Badge tone="warning">Inactivo</Badge>}
                                    </span>
                                </button>
                                <span className="ui-row__trailing">
                                    <span className="ui-row__value tabular">${product.price.toFixed(2)}</span>
                                    <IconButton icon="edit" label={`Editar ${product.name}`} variant="plain" onClick={() => openEditProduct(product)} />
                                    <IconButton icon="trash" label={`Eliminar ${product.name}`} variant="plain" className="is-danger" onClick={() => handleDeleteProduct(product.id, product.name)} />
                                </span>
                            </div>
                        )
                    })}
                </ListGroup>
            )}

            {/* Producto */}
            <Modal
                open={showProductModal}
                onClose={resetProductForm}
                title={editingProduct ? 'Editar producto' : 'Nuevo producto'}
                footer={
                    <>
                        <Button variant="secondary" onClick={resetProductForm}>Cancelar</Button>
                        <Button
                            variant="primary"
                            onClick={handleSaveProduct}
                            loading={savingProduct}
                            disabled={!productName || !productPrice || categories.length === 0}
                        >
                            {editingProduct ? 'Guardar cambios' : 'Crear producto'}
                        </Button>
                    </>
                }
            >
                <form className="ui-form" onSubmit={(e) => { e.preventDefault(); handleSaveProduct() }}>
                    <FormField label="Nombre" htmlFor="product-name">
                        <Input
                            id="product-name"
                            value={productName}
                            onChange={(e) => setProductName(e.target.value)}
                            placeholder="Ej. Taco al pastor"
                            autoComplete="off"
                            data-autofocus
                        />
                    </FormField>

                    <FormField label="Precio" htmlFor="product-price">
                        <CurrencyInput id="product-price" value={productPrice} onChange={(e) => setProductPrice(e.target.value)} placeholder="0.00" />
                    </FormField>

                    <FormField
                        label="Categoría"
                        htmlFor="product-category"
                        trailing={categories.length > 0 && !showInlineCategoryInput
                            ? <button type="button" className="ui-link" onClick={() => setShowInlineCategoryInput(true)}>Nueva categoría</button>
                            : undefined}
                    >
                        {showInlineCategoryInput ? (
                            <div className="menu-inline-category">
                                <Input
                                    aria-label="Nombre de la nueva categoría"
                                    value={inlineCategoryName}
                                    onChange={(e) => setInlineCategoryName(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') { e.preventDefault(); handleCreateInlineCategory() }
                                        if (e.key === 'Escape') { e.stopPropagation(); setShowInlineCategoryInput(false); setInlineCategoryName('') }
                                    }}
                                    placeholder="Ej. Tacos, Bebidas, Postres"
                                    autoFocus
                                />
                                <Button variant="primary" onClick={handleCreateInlineCategory} loading={savingInlineCategory} disabled={!inlineCategoryName.trim()}>Agregar</Button>
                                <Button variant="plain" onClick={() => { setShowInlineCategoryInput(false); setInlineCategoryName('') }}>Cancelar</Button>
                            </div>
                        ) : categories.length === 0 ? (
                            <InlineAlert
                                tone="info"
                                action={<Button size="sm" variant="secondary" leadingIcon="plus" onClick={() => setShowInlineCategoryInput(true)}>Crear categoría</Button>}
                            >
                                Aún no tienes categorías. Crea una para poder agregar productos.
                            </InlineAlert>
                        ) : (
                            <Select id="product-category" value={productCategory} onChange={(e) => setProductCategory(e.target.value)}>
                                <option value="">Sin categoría</option>
                                {categories.map(cat => (
                                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                                ))}
                            </Select>
                        )}
                    </FormField>

                    <FormField
                        label="Inventario vinculado"
                        htmlFor="product-inventory"
                        optional
                        hint="Si el artículo descuenta automáticamente, el stock baja al cobrar."
                    >
                        <Select id="product-inventory" value={productInventoryItemId} onChange={(e) => setProductInventoryItemId(e.target.value)}>
                            <option value="">Sin inventario</option>
                            {inventoryItems.map(item => (
                                <option key={item.id} value={item.id}>
                                    {item.name} — {item.stock_current} {item.unit}{item.track_mode === 'auto' ? ' (automático)' : ''}
                                </option>
                            ))}
                        </Select>
                    </FormField>
                    <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                </form>
            </Modal>

            {/* Categorías: crear y eliminar en un solo lugar */}
            <Modal
                open={showCategoryModal}
                onClose={() => { setCategoryName(''); setShowCategoryModal(false) }}
                title="Categorías"
                description="Agrupan tus productos en el punto de venta."
                footer={<Button variant="primary" onClick={() => { setCategoryName(''); setShowCategoryModal(false) }}>Listo</Button>}
            >
                <form className="menu-inline-category" onSubmit={(e) => { e.preventDefault(); handleSaveCategory() }}>
                    <Input
                        aria-label="Nombre de la nueva categoría"
                        value={categoryName}
                        onChange={(e) => setCategoryName(e.target.value)}
                        placeholder="Nueva categoría (ej. Bebidas)"
                        data-autofocus
                    />
                    <Button type="submit" variant="primary" leadingIcon="plus" loading={savingCategory} disabled={!categoryName}>Agregar</Button>
                </form>

                {categories.length > 0 ? (
                    <div className="ui-list menu-categories">
                        {categories.map(cat => (
                            <div key={cat.id} className="ui-row">
                                <span className="ui-row__main">
                                    <span className="ui-row__title" style={{ display: 'block' }}>{cat.name}</span>
                                    <span className="ui-row__subtitle" style={{ display: 'block' }}>
                                        {getProductCount(cat.id)} {getProductCount(cat.id) === 1 ? 'producto' : 'productos'}
                                        {' · '}{extrasOf(cat.id).length} {extrasOf(cat.id).length === 1 ? 'extra' : 'extras'}
                                    </span>
                                </span>
                                <span className="ui-row__trailing">
                                    <Button variant="tinted" size="sm" leadingIcon="plus" onClick={() => { setShowCategoryModal(false); setExtrasCategory(cat) }}>Extras</Button>
                                    <IconButton icon="trash" label={`Eliminar categoría ${cat.name}`} variant="plain" className="is-danger" onClick={() => handleDeleteCategory(cat.id, cat.name)} />
                                </span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="ui-hint" style={{ marginTop: 'var(--space-4)' }}>Todavía no hay categorías.</p>
                )}
            </Modal>

            {/* Extras (variantes) de una categoría: se ofrecen al agregar sus productos en el POS */}
            <Modal
                open={!!extrasCategory}
                onClose={() => { setExtrasCategory(null); setExtraName(''); setExtraPrice('') }}
                title={extrasCategory ? `Extras · ${extrasCategory.name}` : 'Extras'}
                description="Aplican a todos los productos de esta categoría. Se suman al precio del producto."
                footer={<Button variant="primary" onClick={() => { setExtrasCategory(null); setExtraName(''); setExtraPrice('') }}>Listo</Button>}
            >
                <form className="ui-form" onSubmit={(e) => { e.preventDefault(); handleAddExtra() }}>
                    <FormField label="Nombre del extra" htmlFor="extra-name">
                        <Input id="extra-name" value={extraName} onChange={(e) => setExtraName(e.target.value)}
                            placeholder="Ej. Extra queso, Doble carne, Piña" autoComplete="off" data-autofocus />
                    </FormField>
                    <FormField label="Precio extra" htmlFor="extra-price" hint="Lo que se suma al precio del producto. Déjalo en 0 si no cuesta.">
                        <CurrencyInput id="extra-price" value={extraPrice} onChange={(e) => setExtraPrice(e.target.value)} placeholder="0.00" />
                    </FormField>
                    <Button type="submit" variant="primary" leadingIcon="plus" loading={savingExtra} disabled={!extraName.trim()}>Agregar extra</Button>
                </form>
                {extrasCategory && extrasOf(extrasCategory.id).length > 0 ? (
                    <div className="ui-list menu-categories">
                        {extrasOf(extrasCategory.id).map(extra => (
                            <div key={extra.id} className="ui-row">
                                <span className="ui-row__main">
                                    <span className="ui-row__title" style={{ display: 'block' }}>{extra.name}</span>
                                </span>
                                <span className="ui-row__trailing">
                                    <span className="ui-row__value tabular">{extra.price > 0 ? `+$${extra.price.toFixed(2)}` : 'Sin costo'}</span>
                                    <IconButton icon="trash" label={`Quitar extra ${extra.name}`} variant="plain" className="is-danger" onClick={() => handleDeleteExtra(extra)} />
                                </span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <p className="ui-hint" style={{ marginTop: 'var(--space-4)' }}>Todavía no hay extras en esta categoría.</p>
                )}
            </Modal>

            <LimitReachedModal
                open={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                type="products"
                info={limitInfo}
                showPlanLink={role === 'OWNER'}
            />
        </Page>
    )
}
