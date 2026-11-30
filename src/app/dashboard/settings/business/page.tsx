'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { Page, PageHeader, Section } from '@/components/ui/Page'
import { Switch } from '@/components/ui/Field'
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
    const [permissionOverrides, setPermissionOverrides] = useState<Record<string, string[]>>({})
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [savingPermission, setSavingPermission] = useState<string | null>(null)

    const isOwner = role === 'OWNER'

    const loadSettings = useCallback(async () => {
        if (!businessId) return
        setLoading(true)
        const { data } = await supabase
            .from('businesses')
            .select('operation_mode, kitchen_enabled, permission_overrides')
            .eq('id', businessId)
            .single()
        if (data) {
            setOperationMode((data.operation_mode as 'counter' | 'restaurant') || 'restaurant')
            setKitchenEnabled(data.kitchen_enabled ?? true)
            setPermissionOverrides(data.permission_overrides || {})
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
