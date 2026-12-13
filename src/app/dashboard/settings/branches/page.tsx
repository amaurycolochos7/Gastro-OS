'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { Page, PageHeader } from '@/components/ui/Page'
import { Button } from '@/components/ui/Button'
import { ListGroup, ListRow } from '@/components/ui/Data'
import { FormField, Input, Switch } from '@/components/ui/Field'
import { Badge, EmptyState, InlineAlert, LoadingState } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'
import { BRANCH_COLUMNS } from '@/lib/branch'
import type { Branch } from '@/lib/types'

/** Mensaje claro para los errores que lanzan las funciones create_branch / update_branch. */
function friendly(message: string | undefined): string {
    const m = message || ''
    if (/Ya existe una sucursal/i.test(m)) return 'Ya existe una sucursal con ese nombre.'
    if (/turno de caja abierto/i.test(m)) return 'Esa sucursal tiene un turno de caja abierto. Ciérralo antes de archivarla.'
    if (/principal no se puede archivar/i.test(m)) return 'La sucursal principal no se puede archivar.'
    if (/Solo el dueño/i.test(m)) return 'Solo el dueño puede administrar las sucursales.'
    return 'No se pudo guardar. Intenta de nuevo.'
}

type Draft = { name: string; active: boolean; print: boolean; wa: boolean }

export default function BranchesPage() {
    const { businessId, businessName, role } = useBusiness()
    const supabase = createClient()
    const toast = useToast()
    const [branches, setBranches] = useState<Branch[]>([])
    const [loading, setLoading] = useState(true)
    const [loadError, setLoadError] = useState(false)
    const [editing, setEditing] = useState<Branch | 'new' | null>(null)
    const [draft, setDraft] = useState<Draft>({ name: '', active: true, print: false, wa: false })
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const load = useCallback(async () => {
        if (!businessId) return
        setLoading(true); setLoadError(false)
        const { data, error: e } = await supabase.from('branches').select(BRANCH_COLUMNS).eq('business_id', businessId).order('position')
        if (e) setLoadError(true)
        else setBranches((data ?? []) as Branch[])
        setLoading(false)
    }, [businessId, supabase])

    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
    useEffect(() => { load() }, [load])

    const openNew = () => { setDraft({ name: '', active: true, print: false, wa: false }); setError(null); setEditing('new') }
    const openEdit = (b: Branch) => { setDraft({ name: b.name, active: b.active, print: b.print_enabled, wa: b.whatsapp_orders }); setError(null); setEditing(b) }

    const save = async () => {
        if (!businessId || !editing) return
        const name = draft.name.trim()
        if (!name) { setError('Escribe el nombre de la sucursal.'); return }
        setSaving(true); setError(null)
        const { error: e } = editing === 'new'
            ? await supabase.rpc('create_branch', { p_business_id: businessId, p_name: name, p_print_enabled: draft.print, p_whatsapp_orders: draft.wa })
            : await supabase.rpc('update_branch', { p_branch_id: editing.id, p_name: name, p_active: draft.active, p_print_enabled: draft.print, p_whatsapp_orders: draft.wa })
        setSaving(false)
        if (e) { setError(friendly(e.message)); return }
        toast.success(editing === 'new' ? `${name} ya es una sucursal de tu negocio` : 'Cambios guardados')
        setEditing(null)
        // El menú y el selector de sucursal se arman al entrar: se recarga para verlos al día.
        window.location.reload()
    }

    if (role !== 'OWNER') {
        return <Page><EmptyState icon="lock" title="No tienes acceso a esta sección" description="Solo el propietario administra las sucursales." /></Page>
    }
    if (loading) return <Page><PageHeader title="Sucursales" /><LoadingState label="Cargando sucursales…" /></Page>

    return (
        <Page width="narrow">
            <PageHeader
                title="Sucursales"
                subtitle={businessName || undefined}
                actions={<Button variant="primary" leadingIcon="plus" onClick={openNew}>Nueva sucursal</Button>}
            />
            <InlineAlert tone="info">
                Todas las sucursales comparten el menú, los clientes y el plan. Cada una tiene su propia caja, sus propias ventas y su propio equipo.
                En Reportes ves cada sucursal por separado o todas juntas.
            </InlineAlert>

            {loadError ? (
                <InlineAlert tone="danger" action={<Button size="sm" variant="secondary" onClick={load}>Reintentar</Button>}>No se pudieron cargar las sucursales.</InlineAlert>
            ) : (
                <ListGroup>
                    {branches.map((b) => (
                        <ListRow
                            key={b.id}
                            icon="store"
                            title={b.name}
                            subtitle={[b.is_default ? 'Principal' : null, b.print_enabled ? 'Imprime tickets' : 'Sin impresión', b.whatsapp_orders ? 'Recibe pedidos de WhatsApp' : null].filter(Boolean).join(' · ')}
                            trailing={<>{!b.active && <Badge tone="neutral">Archivada</Badge>}<Button size="sm" variant="secondary" onClick={() => openEdit(b)}>Editar</Button></>}
                        />
                    ))}
                </ListGroup>
            )}

            <Modal
                open={!!editing}
                onClose={() => setEditing(null)}
                title={editing === 'new' ? 'Nueva sucursal' : 'Editar sucursal'}
                description={editing === 'new' ? 'Después podrás agregar a su equipo en Equipo.' : undefined}
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setEditing(null)} disabled={saving}>Cancelar</Button>
                        <Button variant="primary" onClick={save} loading={saving} disabled={!draft.name.trim()}>{editing === 'new' ? 'Crear sucursal' : 'Guardar cambios'}</Button>
                    </>
                }
            >
                <form className="ui-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
                    {error && <InlineAlert tone="danger">{error}</InlineAlert>}
                    <FormField label="Nombre" htmlFor="br-name">
                        <Input id="br-name" placeholder="Ej. Combi Centro" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoComplete="off" data-autofocus />
                    </FormField>
                    <div className="ui-settings">
                        <div className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor="br-print">Imprime tickets</label>
                                <span className="ui-setting__desc">Apágalo si esta sucursal no usa impresora: el POS no ofrecerá imprimir.</span>
                            </span>
                            <Switch id="br-print" label="Imprime tickets" checked={draft.print} onChange={(v) => setDraft({ ...draft, print: v })} />
                        </div>
                        <div className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor="br-wa">Recibe pedidos de WhatsApp</label>
                                <span className="ui-setting__desc">Los pedidos del bot llegan al punto de venta de esta sucursal.</span>
                            </span>
                            <Switch id="br-wa" label="Recibe pedidos de WhatsApp" checked={draft.wa} onChange={(v) => setDraft({ ...draft, wa: v })} />
                        </div>
                        {editing !== 'new' && editing && !editing.is_default && (
                            <div className="ui-settings__row">
                                <span className="ui-setting__text">
                                    <label className="ui-setting__title" htmlFor="br-active">Sucursal activa</label>
                                    <span className="ui-setting__desc">Al archivarla ya no se puede vender en ella, pero su historial y sus reportes se conservan.</span>
                                </span>
                                <Switch id="br-active" label="Sucursal activa" checked={draft.active} onChange={(v) => setDraft({ ...draft, active: v })} />
                            </div>
                        )}
                    </div>
                    <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                </form>
            </Modal>
        </Page>
    )
}
