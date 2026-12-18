'use client'

// Clientes del negocio: nombre, teléfono y sus direcciones con referencias y ubicación.
// Se registran solos con cada pedido; aquí el dueño o el administrador los corrigen y completan.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Page, PageHeader } from '@/components/ui/Page'
import { Button } from '@/components/ui/Button'
import { buttonClass } from '@/components/ui/button-class'
import { ListGroup, ListRow } from '@/components/ui/Data'
import { FormField, Input, SearchInput, Switch, Textarea, PHONE_KEYPAD_PROPS, phoneDigits } from '@/components/ui/Field'
import { Badge, EmptyState, InlineAlert, LoadingState } from '@/components/ui/Feedback'
import { Icon } from '@/components/ui/Icon'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'
import { useDialog } from '@/lib/context/DialogContext'
import { formatPhone, normalizePhone } from '@/lib/whatsapp/phone'
import { ADDRESS_COLUMNS, coordsOf, mapUrlOf, parseMapInput, plainReference, sortAddresses, type SavedAddress } from '@/lib/customers'

type Customer = {
    id: string
    name: string | null
    phone: string | null
    orders_count: number
    customer_addresses: (SavedAddress & { id: string })[] | null
}
type AddressDraft = { id: string | null; address: string; reference: string; map: string; primary: boolean }
type SaveResult = { ok: boolean; code?: string; other?: string; id?: string }

const PAGE_SIZE = 40
const COLUMNS = `id, name, phone, orders_count, customer_addresses(${ADDRESS_COLUMNS})`

function friendly(r: SaveResult | null): string {
    switch (r?.code) {
        case 'PHONE_TAKEN': return `Ese teléfono ya es de ${r.other || 'otro cliente sin nombre'}. No se cambió nada: busca ese cliente o usa otro número.`
        case 'NAME_TAKEN': return 'Ya hay un cliente sin teléfono con ese nombre. Agrega un teléfono o distingue el nombre.'
        case 'BAD_PHONE': return 'El teléfono debe tener 10 dígitos.'
        case 'EMPTY': return 'Escribe al menos el nombre o el teléfono.'
        case 'DUPLICATE_ADDRESS': return 'Este cliente ya tiene guardada esa dirección. Edita la que ya está.'
        case 'BAD_URL': return 'No entendí la ubicación. Pega el enlace completo (https://…) o las coordenadas «16.75, -93.11».'
        case 'FORBIDDEN': return 'Solo el dueño o el administrador pueden cambiar clientes.'
        case 'NOT_FOUND': return 'Ese registro ya no existe. Cierra y vuelve a abrirlo.'
        default: return 'No se pudo guardar. Revisa tu conexión e intenta de nuevo.'
    }
}

const titleOf = (c: Customer) => c.name || (c.phone ? formatPhone(c.phone) : 'Sin nombre')

export default function CustomersPage() {
    const { businessId, businessName, role } = useBusiness()
    const supabase = useMemo(() => createClient(), [])
    const toast = useToast()
    const dialog = useDialog()
    const [list, setList] = useState<Customer[]>([])
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState(false)
    const [query, setQuery] = useState('')
    const [limit, setLimit] = useState(PAGE_SIZE)
    const [open, setOpen] = useState<Customer | 'new' | null>(null)
    const [name, setName] = useState('')
    const [phone, setPhone] = useState('')
    const [address, setAddress] = useState<AddressDraft | null>(null)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const canEdit = role === 'OWNER' || role === 'ADMIN'

    const fetchList = useCallback(async () => {
        const safe = query.replace(/[%,()*\\:."']/g, ' ').trim()
        const digits = query.replace(/\D/g, '')
        let q = supabase.from('customers').select(COLUMNS).eq('business_id', businessId)
            .order('last_order_at', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(limit)
        if (safe) {
            const filters = [`name.ilike.%${safe}%`]
            if (digits.length >= 3) filters.push(`phone.like.%${digits}%`)
            q = q.or(filters.join(','))
        }
        const { data, error: e } = await q
        return e ? null : ((data ?? []) as unknown as Customer[])
    }, [supabase, businessId, query, limit])

    useEffect(() => {
        if (!businessId || !canEdit) return
        let live = true
        const t = setTimeout(async () => {
            const data = await fetchList()
            if (!live) return
            setLoadError(!data)
            if (data) setList(data)
            setLoading(false)
        }, query ? 250 : 0)
        return () => { live = false; clearTimeout(t) }
    }, [businessId, canEdit, fetchList, query])

    const show = (c: Customer | 'new') => {
        setOpen(c); setAddress(null); setError(null)
        setName(c === 'new' ? '' : c.name ?? '')
        setPhone(c === 'new' || !c.phone ? '' : c.phone)
    }

    /** Vuelve a leer el cliente abierto y la lista después de guardar. */
    const refresh = async (id: string) => {
        const [{ data }, all] = await Promise.all([
            supabase.from('customers').select(COLUMNS).eq('id', id).maybeSingle(),
            fetchList(),
        ])
        if (all) setList(all)
        if (data) setOpen(data as unknown as Customer)
    }

    const current = open && open !== 'new' ? open : null
    const dirty = !current || name.trim() !== (current.name ?? '') || phone !== (current.phone ?? '')

    const saveCustomer = async () => {
        const digits = phone ? normalizePhone(phone) : null
        if (phone && !digits) { setError(friendly({ ok: false, code: 'BAD_PHONE' })); return }
        setSaving(true); setError(null)
        const { data, error: e } = await supabase.rpc('admin_save_customer', { p_business_id: businessId, p_id: current?.id ?? null, p_name: name, p_phone: digits })
        const r = (e ? null : data) as SaveResult | null
        if (!r?.ok || !r.id) { setSaving(false); setError(friendly(r)); return }
        setPhone(digits ?? '')
        await refresh(r.id)
        setSaving(false)
        toast.success(current ? 'Datos del cliente guardados' : 'Cliente creado')
    }

    const editAddress = (a: (SavedAddress & { id: string }) | null) => {
        setError(null)
        const point = a ? coordsOf(a) : null
        setAddress({
            id: a?.id ?? null,
            address: a?.address ?? '',
            reference: a ? plainReference(a.reference) : '',
            map: a ? a.map_url || (point ? `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}` : '') : '',
            // Encendido si es la principal o si todavía no hay ninguna.
            primary: !!a?.is_primary || !(current?.customer_addresses || []).some((x) => x.is_primary),
        })
    }

    const saveAddress = async () => {
        if (!current || !address) return
        const map = parseMapInput(address.map)
        if (!map) { setError(friendly({ ok: false, code: 'BAD_URL' })); return }
        setSaving(true); setError(null)
        const { data, error: e } = await supabase.rpc('admin_save_customer_address', {
            p_customer_id: current.id, p_id: address.id, p_address: address.address, p_reference: address.reference,
            p_map_url: map.url, p_lat: map.lat, p_lng: map.lng, p_primary: address.primary,
        })
        const r = (e ? null : data) as SaveResult | null
        if (!r?.ok) { setSaving(false); setError(friendly(r)); return }
        await refresh(current.id)
        setSaving(false)
        setAddress(null)
        toast.success('Dirección guardada')
    }

    const removeCustomer = async () => {
        if (!current) return
        const { count } = await supabase.from('orders').select('id', { count: 'exact', head: true }).eq('customer_id', current.id)
        const orders = count ?? current.orders_count
        const addrs = (current.customer_addresses || []).length
        const who = `${titleOf(current)}${current.name && current.phone ? ` (${formatPhone(current.phone)})` : ''}`
        const ok = await dialog.confirm({
            title: '¿Eliminar este cliente?',
            message: `Vas a eliminar a ${who}: se borran sus datos y ${addrs === 1 ? 'su dirección guardada' : `sus ${addrs} direcciones guardadas`}. `
                + `${orders === 0 ? 'No tiene pedidos.' : `Sus ${orders} ${orders === 1 ? 'pedido no se borra' : 'pedidos no se borran'}: ${orders === 1 ? 'se queda' : 'se quedan'} en el historial, los reportes y los tickets con el nombre y la dirección que tenían.`} `
                + 'Si vuelve a pedir, se registra otra vez como cliente nuevo. Esto no se puede deshacer.',
            confirmText: 'Eliminar cliente', variant: 'danger',
        })
        if (!ok) return
        setSaving(true); setError(null)
        const { data, error: e } = await supabase.rpc('admin_delete_customer', { p_customer_id: current.id })
        const r = (e ? null : data) as SaveResult | null
        setSaving(false)
        if (!r?.ok) { setError(friendly(r)); return }
        setOpen(null); setAddress(null)
        const all = await fetchList()
        if (all) setList(all)
        toast.success('Cliente eliminado')
    }

    const removeAddress = async () => {
        if (!current || !address?.id) return
        const ok = await dialog.confirm({
            title: '¿Eliminar esta dirección?',
            message: `Se quita «${address.address}» de las direcciones guardadas de ${titleOf(current)}. Los pedidos que ya la usaron no cambian.`,
            confirmText: 'Eliminar dirección', variant: 'danger',
        })
        if (!ok) return
        setSaving(true); setError(null)
        const { data, error: e } = await supabase.rpc('admin_delete_customer_address', { p_address_id: address.id })
        const r = (e ? null : data) as SaveResult | null
        if (!r?.ok) { setSaving(false); setError(friendly(r)); return }
        await refresh(current.id)
        setSaving(false); setAddress(null)
        toast.success('Dirección eliminada')
    }

    if (!canEdit) {
        return <Page><EmptyState icon="lock" title="No tienes acceso a esta sección" description="Solo el propietario y el administrador editan clientes. Al vender, sus datos aparecen solos." /></Page>
    }

    const addresses = sortAddresses(current?.customer_addresses)
    const draftMap = address ? parseMapInput(address.map) : null
    const draftUrl = draftMap ? mapUrlOf({ map_url: draftMap.url, lat: draftMap.lat, lng: draftMap.lng }) : null

    return (
        <Page width="narrow">
            <PageHeader
                title="Clientes"
                subtitle={businessName || undefined}
                actions={<Button variant="primary" leadingIcon="plus" onClick={() => show('new')}>Nuevo cliente</Button>}
            />
            <SearchInput value={query} onChange={(v) => { setQuery(v); setLimit(PAGE_SIZE) }} placeholder="Buscar por nombre o teléfono" label="Buscar cliente" />

            {loading ? <LoadingState label="Cargando clientes…" /> : loadError ? (
                <InlineAlert tone="danger">No se pudieron cargar los clientes. Revisa tu conexión y vuelve a entrar.</InlineAlert>
            ) : list.length === 0 ? (
                <EmptyState icon="user" title={query ? 'Sin coincidencias' : 'Todavía no hay clientes'} description={query ? 'Prueba con otra parte del nombre o del número.' : 'Se guardan solos con cada pedido que lleva nombre o teléfono.'} />
            ) : (
                <ListGroup footer={list.length >= limit ? undefined : `${list.length} ${list.length === 1 ? 'cliente' : 'clientes'}`}>
                    {list.map((c) => {
                        const first = sortAddresses(c.customer_addresses)[0]
                        return (
                            <ListRow
                                key={c.id}
                                icon="user"
                                title={titleOf(c)}
                                subtitle={[c.name && c.phone ? formatPhone(c.phone) : null, !c.phone ? 'sin teléfono' : null, first?.address || 'sin dirección'].filter(Boolean).join(' · ')}
                                value={`${c.orders_count} ${c.orders_count === 1 ? 'pedido' : 'pedidos'}`}
                                chevron
                                onClick={() => show(c)}
                            />
                        )
                    })}
                </ListGroup>
            )}
            {!loading && !loadError && list.length >= limit && (
                <Button variant="secondary" block onClick={() => setLimit(limit + PAGE_SIZE)}>Ver más clientes</Button>
            )}

            <Modal
                open={!!open}
                onClose={() => (address ? (setAddress(null), setError(null)) : setOpen(null))}
                dismissable={!saving}
                title={address ? (address.id ? 'Editar dirección' : 'Nueva dirección') : open === 'new' ? 'Nuevo cliente' : current ? titleOf(current) : ''}
                description={address && current ? titleOf(current) : undefined}
                footer={address ? (
                    <>
                        <Button variant="secondary" onClick={() => { setAddress(null); setError(null) }} disabled={saving}>Volver</Button>
                        <Button variant="primary" onClick={saveAddress} loading={saving} disabled={!address.address.trim()}>Guardar dirección</Button>
                    </>
                ) : (
                    <>
                        <Button variant="secondary" onClick={() => setOpen(null)} disabled={saving}>Cerrar</Button>
                        <Button variant="primary" onClick={saveCustomer} loading={saving} disabled={!dirty || (!name.trim() && !phone)}>{current ? 'Guardar datos' : 'Crear cliente'}</Button>
                    </>
                )}
            >
                {error && <InlineAlert tone="danger">{error}</InlineAlert>}
                {address ? (
                    <form className="ui-form" onSubmit={(e) => { e.preventDefault(); void saveAddress() }}>
                        <FormField label="Dirección" htmlFor="cu-address" hint="Calle, número y colonia.">
                            <Input id="cu-address" maxLength={200} autoComplete="off" value={address.address} onChange={(e) => setAddress({ ...address, address: e.target.value })} data-autofocus />
                        </FormField>
                        <FormField label="Referencias" optional htmlFor="cu-reference" hint="El repartidor las ve en el pedido y el cliente cuando el bot le confirma su dirección.">
                            <Textarea id="cu-reference" rows={3} maxLength={300} value={address.reference} onChange={(e) => setAddress({ ...address, reference: e.target.value })} />
                        </FormField>
                        <FormField label="Ubicación en el mapa" optional htmlFor="cu-map" hint="Pega el enlace de Google Maps o las coordenadas.">
                            <Input id="cu-map" autoComplete="off" autoCapitalize="off" maxLength={500} invalid={!draftMap} value={address.map} onChange={(e) => setAddress({ ...address, map: e.target.value })} />
                        </FormField>
                        {draftUrl && <a className={buttonClass({ variant: 'secondary' })} href={draftUrl} target="_blank" rel="noopener noreferrer"><Icon name="pin" size={18} /> Abrir mapa</a>}
                        <div className="ui-settings">
                            <div className="ui-settings__row">
                                <span className="ui-setting__text">
                                    <label className="ui-setting__title" htmlFor="cu-primary">Proponer primero esta dirección</label>
                                    <span className="ui-setting__desc">Es la que aparece al vender y la que el bot pregunta.</span>
                                </span>
                                <Switch id="cu-primary" label="Proponer primero esta dirección" checked={address.primary} onChange={(v) => setAddress({ ...address, primary: v })} />
                            </div>
                        </div>
                        {address.id && <Button variant="danger-tinted" leadingIcon="trash" onClick={removeAddress} disabled={saving}>Eliminar dirección</Button>}
                        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                    </form>
                ) : (
                    <form className="ui-form" onSubmit={(e) => { e.preventDefault(); if (dirty) void saveCustomer() }}>
                        <FormField label="Nombre" optional htmlFor="cu-name">
                            <Input id="cu-name" maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
                        </FormField>
                        <FormField label="Teléfono (WhatsApp)" optional htmlFor="cu-phone" hint="10 dígitos.">
                            <Input id="cu-phone" {...PHONE_KEYPAD_PROPS} maxLength={15} autoComplete="off" value={phone} onChange={(e) => setPhone(phoneDigits(e.target.value))} />
                        </FormField>
                        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                        {current && (
                            <>
                                {addresses.length > 0 && (
                                    <ListGroup>
                                        {addresses.map((a) => (
                                            <ListRow
                                                key={a.id}
                                                icon="pin"
                                                title={a.address}
                                                subtitle={[plainReference(a.reference) || 'sin referencias', mapUrlOf(a) ? 'con ubicación' : null, a.admin_edited_at ? 'escrita por el negocio' : null].filter(Boolean).join(' · ')}
                                                trailing={a.is_primary ? <Badge tone="neutral">Principal</Badge> : undefined}
                                                chevron
                                                onClick={() => editAddress(a as SavedAddress & { id: string })}
                                            />
                                        ))}
                                    </ListGroup>
                                )}
                                <Button block variant="secondary" leadingIcon="plus" onClick={() => editAddress(null)}>Agregar dirección</Button>
                                <Button block variant="danger-tinted" leadingIcon="trash" onClick={removeCustomer} disabled={saving}>Eliminar cliente</Button>
                            </>
                        )}
                    </form>
                )}
            </Modal>
        </Page>
    )
}
