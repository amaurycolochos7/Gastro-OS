'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { Button } from '@/components/ui/Button'
import { FormField, Input, Switch } from '@/components/ui/Field'
import { computeCardFee, money } from '@/lib/cash/report'
import { EmptyState, LoadingState } from '@/components/ui/Feedback'
import { useToast } from '@/components/ui/Toast'

export default function BusinessSettingsPage() {
    const { businessId, businessName, role } = useBusiness()
    const { alert } = useDialog()
    const supabase = createClient()
    const router = useRouter()
    const toast = useToast()

    const [operationMode, setOperationMode] = useState<'counter' | 'restaurant'>('restaurant')
    const [kitchenEnabled, setKitchenEnabled] = useState(true)
    const [dineIn, setDineIn] = useState(true)
    const [menuOn, setMenuOn] = useState(false)
    const [menuSlug, setMenuSlug] = useState('')
    const [savingMenu, setSavingMenu] = useState(false)
    const [permissionOverrides, setPermissionOverrides] = useState<Record<string, string[]>>({})
    const [cardPercent, setCardPercent] = useState('3.5')
    const [cardVat, setCardVat] = useState('16')
    const [savingFee, setSavingFee] = useState(false)
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [savingPermission, setSavingPermission] = useState<string | null>(null)

    const isOwner = role === 'OWNER'

    const loadSettings = useCallback(async () => {
        if (!businessId) return
        setLoading(true)
        const { data } = await supabase
            .from('businesses')
            .select('operation_mode, kitchen_enabled, dine_in_enabled, permission_overrides, card_fee_percent, card_fee_vat_percent')
            .eq('id', businessId)
            .single()
        const [{ data: bz }, { data: wa }] = await Promise.all([
            supabase.from('businesses').select('menu_slug').eq('id', businessId).maybeSingle(),
            supabase.from('wa_settings').select('web_menu_enabled').eq('business_id', businessId).maybeSingle(),
        ])
        setMenuSlug((bz?.menu_slug as string | null) ?? '')
        setMenuOn(wa?.web_menu_enabled === true)
        if (data) {
            setOperationMode((data.operation_mode as 'counter' | 'restaurant') || 'restaurant')
            setKitchenEnabled(data.kitchen_enabled ?? true)
            setDineIn(data.dine_in_enabled ?? true)
            setPermissionOverrides(data.permission_overrides || {})
            setCardPercent(String(Number(data.card_fee_percent ?? 3.5)))
            setCardVat(String(Number(data.card_fee_vat_percent ?? 16)))
        }
        setLoading(false)
    }, [businessId, supabase])

    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
    useEffect(() => { loadSettings() }, [loadSettings])

    const handleToggleKitchen = async (checked: boolean) => {
        if (!businessId) return
        const previous = kitchenEnabled
        setKitchenEnabled(checked)
        setSaving(true)
        const { data, error } = await supabase.rpc('set_kitchen_enabled', {
            p_business_id: businessId,
            p_enabled: checked,
        })
        setSaving(false)
        if (error || !data?.success) {
            setKitchenEnabled(previous)
            await alert({
                title: 'No se pudo actualizar',
                message: error?.message || data?.message || 'Intenta de nuevo.',
                variant: 'warning',
            })
            return
        }
        toast.success(checked ? 'Cocina activada' : 'Cocina desactivada')
        router.refresh()
    }

    const handleToggleDineIn = async (checked: boolean) => {
        if (!businessId) return
        const previous = dineIn
        setDineIn(checked)
        setSaving(true)
        const { data, error } = await supabase.rpc('set_dine_in_enabled', { p_business_id: businessId, p_enabled: checked })
        setSaving(false)
        if (error || !data?.success) {
            setDineIn(previous)
            await alert({ title: 'No se pudo actualizar', message: error?.message || data?.message || 'Intenta de nuevo.', variant: 'warning' })
            return
        }
        toast.success(checked ? 'Servicio «Aquí» activado' : 'Servicio «Aquí» desactivado')
        router.refresh()
    }

    const slugOk = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(menuSlug)
    const handleSaveMenu = async (enabled: boolean) => {
        if (!businessId) return
        const previous = menuOn
        setMenuOn(enabled)
        setSavingMenu(true)
        const { data, error } = await supabase.rpc('set_web_menu', { p_business_id: businessId, p_enabled: enabled, p_slug: menuSlug })
        setSavingMenu(false)
        if (error || !data?.success) {
            setMenuOn(previous)
            await alert({ title: 'No se pudo guardar', message: error?.message || data?.message || 'Intenta de nuevo.', variant: 'warning' })
            return
        }
        toast.success(enabled ? 'Menú en línea activado' : 'Menú en línea guardado')
    }

    const decimal = (v: string) => v.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 5)

    const handleSaveCardFee = async () => {
        if (!businessId) return
        const percent = Number(cardPercent), vat = Number(cardVat)
        if (!Number.isFinite(percent) || percent < 0 || percent > 20 || !Number.isFinite(vat) || vat < 0 || vat > 30) {
            toast.error('Revisa los porcentajes: la comisión va de 0 a 20 y el IVA de 0 a 30.')
            return
        }
        setSavingFee(true)
        const { data, error } = await supabase.rpc('set_card_fee', { p_business_id: businessId, p_percent: percent, p_vat_percent: vat })
        setSavingFee(false)
        if (error || !data?.success) {
            await alert({ title: 'No se pudo guardar', message: error?.message || data?.message || 'Intenta de nuevo.', variant: 'warning' })
            return
        }
        toast.success('Comisión guardada')
    }

    const handleToggleCashierPermission = async (permission: string, checked: boolean) => {
        if (!businessId) return
        const previous = permissionOverrides
        const roles = checked ? ['CASHIER'] : []
        setPermissionOverrides(prev => ({ ...prev, [permission]: roles }))
        setSavingPermission(permission)
        const { data, error } = await supabase.rpc('set_permission_override', {
            p_business_id: businessId,
            p_permission: permission,
            p_roles: roles,
        })
        setSavingPermission(null)
        if (error || !data?.success) {
            setPermissionOverrides(previous)
            await alert({
                title: 'No se pudo actualizar',
                message: error?.message || data?.message || 'Intenta de nuevo.',
                variant: 'warning',
            })
            return
        }
        toast.success('Permiso actualizado')
        router.refresh()
    }

    if (!isOwner) {
        return (
            <Page>
                <EmptyState icon="lock" title="No tienes acceso a esta sección" description="Solo el propietario puede cambiar la configuración del negocio." />
            </Page>
        )
    }

    if (loading) {
        return <Page width="narrow"><PageHeader title="Negocio" /><LoadingState label="Cargando configuración…" /></Page>
    }

    const cashierCan = (permission: string) => (permissionOverrides[permission] || []).includes('CASHIER')

    const permissionRows: { permission: string; title: string; desc: string }[] = [
        { permission: 'order:cancel', title: 'Cancelar órdenes', desc: 'Solo órdenes que todavía no tienen ningún pago registrado.' },
        { permission: 'order:change_status', title: 'Preparar pedidos', desc: 'Marcar «listo» y entregar cuando hay monitor de cocina.' },
        { permission: 'order:discount', title: 'Aplicar descuentos', desc: 'Descuentos al cobrar; queda registrado el motivo.' },
        { permission: 'payment:void', title: 'Anular pagos', desc: 'Solo pagos del turno de caja que sigue abierto.' },
        { permission: 'payment:refund', title: 'Hacer reembolsos', desc: 'Solo pagos de turnos de caja ya cerrados.' },
    ]

    return (
        <Page width="narrow">
            <PageHeader title="Negocio" subtitle={businessName || undefined} />

            <Section title="Operación" id="operacion">
                <div className="ui-settings">
                    <div className="ui-settings__row">
                        <span className="ui-setting__text">
                            <label className="ui-setting__title" htmlFor="kitchen-switch">Módulo de cocina</label>
                            <span className="ui-setting__desc">
                                Actívalo si preparas pedidos en cocina antes de servirlos. Para venta directa de barra o mostrador puedes dejarlo apagado: las órdenes abiertas se llaman “cuentas” y el cobro es más directo.
                                {operationMode === 'counter' && !kitchenEnabled && ' Tu negocio está en modo mostrador/barra; por eso viene apagado.'}
                            </span>
                        </span>
                        <Switch id="kitchen-switch" label="Módulo de cocina" checked={kitchenEnabled} disabled={saving} onChange={handleToggleKitchen} />
                    </div>
                    <div className="ui-settings__row">
                        <span className="ui-setting__text">
                            <label className="ui-setting__title" htmlFor="dinein-switch">Servicio «Aquí» (en local)</label>
                            <span className="ui-setting__desc">
                                Apágalo si el negocio solo vende para llevar y a domicilio: el punto de venta ya no ofrece «Aquí». Aplica a todas las sucursales.
                            </span>
                        </span>
                        <Switch id="dinein-switch" label="Servicio Aquí" checked={dineIn} disabled={saving} onChange={handleToggleDineIn} />
                    </div>
                </div>
            </Section>

            <Section
                title="Menú en línea"
                description="Una página con tu menú para que los clientes armen su pedido y lo manden a tu WhatsApp. El bot lo reconoce y le contesta con el resumen; tú lo aceptas desde el punto de venta."
                id="menu-en-linea"
            >
                <div className="ui-form">
                    <div className="ui-settings">
                        <div className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor="webmenu-switch">Recibir pedidos desde la página</label>
                                <span className="ui-setting__desc">Se ofrece lo mismo que al bot de WhatsApp (productos y categorías apagados, horario). Necesita el WhatsApp vinculado.</span>
                            </span>
                            <Switch id="webmenu-switch" label="Menú en línea" checked={menuOn} disabled={savingMenu || (!menuOn && !slugOk)} onChange={handleSaveMenu} />
                        </div>
                    </div>
                    <FormField label="Dirección del menú" htmlFor="menu-slug" hint="Solo letras sin acento, números y guiones. Ejemplo: burgerclub">
                        <Input id="menu-slug" autoComplete="off" autoCapitalize="none" maxLength={40} value={menuSlug} onChange={(e) => setMenuSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
                    </FormField>
                    {slugOk && (
                        <p className="ui-field__hint">
                            Enlace para tus clientes: <strong>{`https://${menuSlug}.gastroos.cloud`}</strong> (también funciona <strong>{`https://gastroos.cloud/m/${menuSlug}`}</strong>).
                        </p>
                    )}
                    <div>
                        <Button variant="primary" loading={savingMenu} disabled={!slugOk} onClick={() => handleSaveMenu(menuOn)}>Guardar dirección</Button>
                    </div>
                </div>
            </Section>

            <Section
                title="Comisión de la terminal"
                description="Los pagos con tarjeta los absorbe el negocio: al cliente no se le cobra nada. Esta tarifa solo sirve para mostrar, en el cierre de turno, cuánto descuenta Mercado Pago."
                id="comision"
            >
                <div className="ui-form">
                    <div className="ui-form-row">
                        <FormField label="Comisión (%)" htmlFor="card-fee" hint="Mercado Pago Point: 3.5 por pago de contado.">
                            <Input id="card-fee" inputMode="decimal" autoComplete="off" value={cardPercent} onChange={(e) => setCardPercent(decimal(e.target.value))} />
                        </FormField>
                        <FormField label="IVA sobre la comisión (%)" htmlFor="card-vat" hint="En México es 16.">
                            <Input id="card-vat" inputMode="decimal" autoComplete="off" value={cardVat} onChange={(e) => setCardVat(decimal(e.target.value))} />
                        </FormField>
                    </div>
                    <p className="ui-field__hint">
                        {(() => {
                            const f = computeCardFee(1000, { percent: Number(cardPercent) || 0, vatPercent: Number(cardVat) || 0 })
                            return `Ejemplo: de cada ${money(1000)} cobrados con tarjeta se descuentan ${money(f.total)} y te quedan ${money(f.net)}.`
                        })()}
                    </p>
                    <div>
                        <Button variant="primary" loading={savingFee} onClick={handleSaveCardFee} disabled={cardPercent === '' || cardVat === ''}>Guardar comisión</Button>
                    </div>
                </div>
            </Section>

            <Section
                title="Permisos del cajero"
                description="Por defecto, solo el propietario y los administradores pueden hacer estas acciones."
                id="permisos"
            >
                <div className="ui-settings">
                    {permissionRows.map(row => (
                        <div key={row.permission} className="ui-settings__row">
                            <span className="ui-setting__text">
                                <label className="ui-setting__title" htmlFor={`perm-${row.permission}`}>{row.title}</label>
                                <span className="ui-setting__desc">{row.desc}</span>
                            </span>
                            <Switch
                                id={`perm-${row.permission}`}
                                label={`El cajero puede: ${row.title.toLowerCase()}`}
                                checked={cashierCan(row.permission)}
                                disabled={savingPermission === row.permission}
                                onChange={(v) => handleToggleCashierPermission(row.permission, v)}
                            />
                        </div>
                    ))}
                </div>
            </Section>
        </Page>
    )
}
