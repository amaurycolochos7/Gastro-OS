'use client'

import { useState, useEffect, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useBusiness } from '@/lib/context/BusinessContext'
import { useDialog } from '@/lib/context/DialogContext'
import { Role } from '@/lib/types'
import { checkLimit, LimitResult } from '@/lib/limits'
import { LimitReachedModal } from '@/components/LimitReachedModal'
import { Page, PageHeader } from '@/components/ui/Page'
import { Button } from '@/components/ui/Button'
import { DataTable, Avatar } from '@/components/ui/Data'
import { FormField, Input, PhoneInput, Select } from '@/components/ui/Field'
import { Badge, EmptyState, InlineAlert, LoadingState, StatusIndicator, StatusTone } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'

interface TeamMember {
    id: string
    user_id: string
    role: Role
    status: 'pending' | 'active' | 'disabled'
    created_at: string
    /** null = trabaja en todas las sucursales. */
    branch_id: string | null
    /** Los pone el servidor (la tabla de membresías no trae nombre ni correo). */
    name: string | null
    email: string | null
    phone: string | null
}

const ROLES_DISPLAY: Record<Role, string> = {
    OWNER: 'Dueño',
    ADMIN: 'Administrador',
    CASHIER: 'Cajero',
    KITCHEN: 'Cocina',
    INVENTORY: 'Inventario'
}

const ROLES_INVITABLE: Role[] = ['ADMIN', 'CASHIER', 'KITCHEN', 'INVENTORY']

const STATUS_DISPLAY: Record<TeamMember['status'], { label: string; tone: StatusTone }> = {
    pending: { label: 'Pendiente', tone: 'warn' },
    active: { label: 'Activo', tone: 'ok' },
    disabled: { label: 'Desactivado', tone: 'neutral' }
}

/** Qué ve cada rol (alineado con lib/navigation.ts). */
const ROLE_HELP: Record<Role, string> = {
    OWNER: 'Acceso completo al negocio.',
    ADMIN: 'Opera y administra menú, inventario y reportes. No gestiona el equipo ni el plan.',
    CASHIER: 'Vende, cobra y hace su corte de caja. Solo ve Punto de venta, Órdenes y Caja.',
    KITCHEN: 'Solo ve la pantalla de cocina.',
    INVENTORY: 'Gestiona el inventario.',
}

// MAX_USERS_V1 removed — now using checkLimit() from limits.ts

export default function TeamPage() {
    const { businessId, businessName, role: currentUserRole, userId, branches, branchId } = useBusiness()
    const { confirm, alert } = useDialog()
    const [members, setMembers] = useState<TeamMember[]>([])
    const [loadError, setLoadError] = useState<string | null>(null)
    const [loading, setLoading] = useState(true)

    // Modal crear empleado
    const [showCreateModal, setShowCreateModal] = useState(false)
    const [newName, setNewName] = useState('')
    const [newEmail, setNewEmail] = useState('')
    const [newPhone, setNewPhone] = useState('')
    const [newPassword, setNewPassword] = useState('')
    const [newRole, setNewRole] = useState<Role>('CASHIER')
    // '' = todas las sucursales
    const [newBranch, setNewBranch] = useState<string>(branchId ?? '')
    const [creating, setCreating] = useState(false)
    const [createError, setCreateError] = useState<string | null>(null)

    // Modal editar persona (nombre, correo, teléfono, contraseña y rol)
    const [editingMember, setEditingMember] = useState<TeamMember | null>(null)
    const [editName, setEditName] = useState('')
    const [editEmail, setEditEmail] = useState('')
    const [editPhone, setEditPhone] = useState('')
    const [editPassword, setEditPassword] = useState('')
    const [editRole, setEditRole] = useState<Role>('CASHIER')
    const [editBranch, setEditBranch] = useState<string>('')
    const [savingEdit, setSavingEdit] = useState(false)
    const [editError, setEditError] = useState<string | null>(null)


    const supabase = createClient()
    const toast = useToast()
    const isOwner = currentUserRole === 'OWNER'

    const loadTeam = useCallback(async () => {
        if (!businessId) return

        setLoading(true)
        setLoadError(null)
        // La lista la arma el servidor: la política de acceso de la tabla solo deja ver la fila propia,
        // así que leerla desde aquí dejaba al dueño sin ver a sus empleados.
        try {
            const res = await fetch('/api/team/members', { cache: 'no-store' })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) throw new Error(data.error || 'No se pudo cargar el equipo')
            setMembers(data.members || [])
        } catch (e) {
            setLoadError((e as Error).message || 'No se pudo cargar el equipo')
        }
        setLoading(false)
    }, [businessId])

    useEffect(() => {
        if (businessId) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial (patrón original)
            loadTeam()
        }
    }, [businessId, loadTeam])


    const [limitInfo, setLimitInfo] = useState<LimitResult | null>(null)
    const [showLimitModal, setShowLimitModal] = useState(false)

    const handleCreateMember = async () => {
        if (!businessId || !newName || !newPassword) return
        if (!newEmail && !newPhone) {
            setCreateError('Se requiere email o teléfono')
            return
        }

        // Verificar límite de usuarios (dinámico desde BD)
        const result = await checkLimit(supabase, businessId, 'users')
        if (!result.allowed) {
            setLimitInfo(result)
            setShowLimitModal(true)
            return
        }

        if (newPassword.length < 6) {
            setCreateError('La contraseña debe tener al menos 6 caracteres')
            return
        }

        // Verificar que no exista ya (por email)
        if (newEmail) {
            const exists = members.some(m => m.email?.toLowerCase() === newEmail.trim().toLowerCase())
            if (exists) {
                setCreateError('Este correo ya está en tu equipo')
                return
            }
        }

        setCreating(true)
        setCreateError(null)

        try {
            const response = await fetch('/api/team/create-member', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: newName.trim(),
                    email: newEmail.trim() || null,
                    phone: newPhone.trim() || null,
                    password: newPassword,
                    role: newRole,
                    branchId: newBranch || null,
                    businessId,
                })
            })

            const data = await response.json()

            if (!response.ok) {
                setCreateError(data.error || 'Error al crear empleado')
                setCreating(false)
                return
            }

            // Exito
            const created = newName.trim()
            const how = newEmail.trim() || newPhone.trim()
            setShowCreateModal(false)
            setNewName('')
            setNewEmail('')
            setNewPhone('')
            setNewPassword('')
            setNewRole('CASHIER')
            setNewBranch(branchId ?? '')
            await loadTeam()
            toast.success(`${created} ya está en tu equipo. Entra con ${how}${newEmail.trim() && newPhone.trim() ? ' (o con su teléfono)' : ''}.`)
        } catch (error) {
            console.error('Error:', error)
            setCreateError('Error de conexión')
        }

        setCreating(false)
    }


    const openEdit = (member: TeamMember) => {
        setEditingMember(member)
        setEditName(member.name || '')
        setEditEmail(member.email || '')
        setEditPhone(member.phone ? member.phone.replace(/\D/g, '').slice(-10) : '')
        setEditPassword('')
        setEditRole(member.role)
        setEditBranch(member.branch_id ?? '')
        setEditError(null)
    }

    const handleSaveEdit = async () => {
        if (!editingMember) return
        const m = editingMember
        const body: Record<string, string | null> = {}
        if (editName.trim() && editName.trim() !== (m.name || '')) body.name = editName.trim()
        if (editEmail.trim() && editEmail.trim().toLowerCase() !== (m.email || '').toLowerCase()) body.email = editEmail.trim()
        const oldPhone = m.phone ? m.phone.replace(/\D/g, '').slice(-10) : ''
        if (editPhone && editPhone !== oldPhone) body.phone = editPhone
        if (editPassword) body.password = editPassword
        if (editRole !== m.role) body.role = editRole
        if (editBranch !== (m.branch_id ?? '')) body.branchId = editBranch || null

        if (Object.keys(body).length === 0) { setEditingMember(null); return }
        if (body.phone && (body.phone as string).length !== 10) { setEditError('El teléfono debe tener 10 dígitos.'); return }
        if (body.password && (body.password as string).length < 6) { setEditError('La contraseña debe tener al menos 6 caracteres.'); return }

        setSavingEdit(true)
        setEditError(null)
        try {
            const res = await fetch(`/api/team/members/${m.id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) { setEditError(data.error || 'No se pudo guardar. Intenta de nuevo.'); setSavingEdit(false); return }
            toast.success(body.password ? 'Cambios guardados. La nueva contraseña ya funciona.' : 'Cambios guardados')
            setEditingMember(null)
            await loadTeam()
        } catch {
            setEditError('Error de conexión. Intenta de nuevo.')
        }
        setSavingEdit(false)
    }

    const handleReactivate = async (member: TeamMember) => {
        const res = await fetch(`/api/team/members/${member.id}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'active' }),
        }).catch(() => null)
        const data = res ? await res.json().catch(() => ({})) : {}
        if (!res?.ok) { toast.error(data.error || 'No se pudo reactivar. Revisa tu conexión.'); return }
        toast.success(`${getMemberName(member)} vuelve a tener acceso`)
        loadTeam()
    }

    const handleRemoveAccess = async (member: TeamMember) => {
        // Regla: OWNER no puede quitarse a sí mismo
        if (member.user_id === userId && member.role === 'OWNER') {
            await alert({
                title: 'No puedes quitarte a ti mismo',
                message: 'Como dueño del negocio, no puedes quitar tu propio acceso.',
                variant: 'warning'
            })
            return
        }

        // Regla: No quitar al único OWNER
        const owners = members.filter(m => m.role === 'OWNER' && m.status === 'active')
        if (member.role === 'OWNER' && owners.length === 1) {
            await alert({
                title: 'Necesitas al menos un dueño',
                message: 'No puedes quitar al único dueño del negocio.',
                variant: 'warning'
            })
            return
        }

        const memberName = getMemberName(member)
        const confirmed = await confirm({
            title: 'Desactivar usuario',
            message: `¿Desactivar a ${memberName}? Pierde el acceso al instante. Su historial se conserva y puedes reactivarlo después.`,
            confirmText: 'Desactivar',
            variant: 'danger'
        })

        if (!confirmed) return

        try {
            const res = await fetch(`/api/team/members/${member.id}`, { method: 'DELETE' })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) toast.error(data.error || 'No se pudo quitar el acceso.')
            else toast.success(`${memberName} ya no tiene acceso`)
        } catch {
            toast.error('Error de conexión. Intenta de nuevo.')
        }
        await loadTeam()
    }

    const handleResendInvite = async (member: TeamMember) => {
        // El reenvío no está implementado en el servidor: se informa con honestidad
        // (antes se mostraba "Invitación reenviada" sin enviar nada).
        await alert({
            title: 'Reenvío no disponible',
            message: `Todavía no es posible reenviar invitaciones. Comparte con ${getMemberName(member)} sus datos de acceso directamente.`,
            variant: 'primary'
        })
    }

    const getMemberEmail = (member: TeamMember) => member.email || member.phone || 'Sin correo'

    const getMemberName = (member: TeamMember) => member.name || getMemberEmail(member)

    const hasBranches = branches.length > 1
    const branchLabel = (m: TeamMember) => m.role === 'OWNER' || !m.branch_id ? 'Todas las sucursales' : (branches.find(b => b.id === m.branch_id)?.name ?? 'Sucursal')
    const branchSelect = (id: string, value: string, onChange: (v: string) => void) => (
        <FormField label="Sucursal" htmlFor={id} hint="En cuál sucursal trabaja. Solo verá y operará lo de esa sucursal.">
            <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
                <option value="">Todas las sucursales</option>
                {branches.filter(b => b.active || b.id === value).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
        </FormField>
    )

    if (!isOwner) {
        return (
            <Page>
                <EmptyState icon="lock" title="No tienes acceso a esta sección" description="Solo el propietario puede gestionar el equipo." />
            </Page>
        )
    }

    if (loading) {
        return <Page><PageHeader title="Equipo" /><LoadingState label="Cargando equipo…" /></Page>
    }

    const visibleMembers = members
    const activeCount = members.filter(m => m.status !== 'disabled').length

    const memberActions = (member: TeamMember) => member.status === 'pending' ? (
        <Button size="sm" variant="secondary" onClick={() => handleResendInvite(member)}>Reenviar</Button>
    ) : member.status === 'disabled' ? (
        <Button size="sm" variant="secondary" onClick={() => handleReactivate(member)}>Reactivar</Button>
    ) : member.role !== 'OWNER' ? (
        <>
            <Button size="sm" variant="secondary" onClick={() => openEdit(member)}>Editar</Button>
            <Button size="sm" variant="danger-tinted" onClick={() => handleRemoveAccess(member)}>Desactivar</Button>
        </>
    ) : null

    return (
        <Page>
            <PageHeader
                title="Equipo"
                subtitle={`${businessName ? businessName + ' · ' : ''}${activeCount} ${activeCount === 1 ? 'persona' : 'personas'}`}
                actions={<Button variant="primary" leadingIcon="plus" onClick={() => { setCreateError(null); setShowCreateModal(true) }}>Agregar empleado</Button>}
            />

            {loadError && (
                <InlineAlert tone="danger" action={<Button size="sm" variant="secondary" onClick={() => loadTeam()}>Reintentar</Button>}>
                    {loadError}
                </InlineAlert>
            )}

            <DataTable<TeamMember>
                caption="Miembros del equipo"
                rows={visibleMembers}
                rowKey={(m) => m.id}
                empty={<EmptyState icon="users" title="Aún no hay empleados" description="Agrega a tu equipo para que cada quien entre con su propia cuenta." />}
                columns={[
                    {
                        key: 'person', header: 'Persona', render: (m) => (
                            <span className="team-person">
                                <Avatar name={getMemberName(m)} size="sm" />
                                <span className="team-person__text">
                                    <strong>{getMemberName(m)}</strong>
                                    <span>{getMemberEmail(m)}</span>
                                </span>
                            </span>
                        ),
                    },
                    { key: 'role', header: 'Rol', render: (m) => <Badge tone={m.role === 'OWNER' ? 'accent' : 'neutral'}>{ROLES_DISPLAY[m.role]}</Badge> },
                    ...(hasBranches ? [{ key: 'branch', header: 'Sucursal', render: (m: TeamMember) => <span>{branchLabel(m)}</span> }] : []),
                    { key: 'status', header: 'Estado', render: (m) => <StatusIndicator tone={STATUS_DISPLAY[m.status].tone} label={STATUS_DISPLAY[m.status].label} /> },
                    { key: 'actions', header: <span className="sr-only">Acciones</span>, render: (m) => <span className="team-actions">{memberActions(m)}</span> },
                ]}
                renderMobile={(m) => (
                    <div className="ui-row team-row">
                        <span className="ui-row__icon"><Avatar name={getMemberName(m)} size="sm" /></span>
                        <span className="ui-row__main">
                            <span className="ui-row__title" style={{ display: 'block' }}>{getMemberName(m)}</span>
                            <span className="ui-row__subtitle" style={{ display: 'block' }}>{ROLES_DISPLAY[m.role]}{hasBranches ? ` · ${branchLabel(m)}` : ''} · {STATUS_DISPLAY[m.status].label}</span>
                        </span>
                        <span className="team-actions">{memberActions(m)}</span>
                    </div>
                )}
            />

            {/* Crear empleado */}
            <Modal
                open={showCreateModal}
                onClose={() => setShowCreateModal(false)}
                title="Agregar empleado"
                description="Entrará con su correo o su teléfono y la contraseña que definas."
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setShowCreateModal(false)}>Cancelar</Button>
                        <Button
                            variant="primary"
                            onClick={handleCreateMember}
                            loading={creating}
                            disabled={!newName || !newPassword || (!newEmail && !newPhone)}
                        >
                            Agregar empleado
                        </Button>
                    </>
                }
            >
                <form className="ui-form" onSubmit={(e) => { e.preventDefault(); handleCreateMember() }}>
                    {createError && <InlineAlert tone="danger">{createError}</InlineAlert>}

                    <FormField label="Nombre completo" htmlFor="tm-name">
                        <Input id="tm-name" placeholder="Ej. Juan Pérez" value={newName} onChange={(e) => setNewName(e.target.value)} autoComplete="off" data-autofocus />
                    </FormField>

                    <div className="ui-form-row">
                        <FormField label="Correo" htmlFor="tm-email" optional>
                            <Input id="tm-email" type="email" placeholder="correo@ejemplo.com" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} autoComplete="off" />
                        </FormField>
                        <FormField label="Teléfono" htmlFor="tm-phone" optional>
                            <PhoneInput id="tm-phone" placeholder="55 1234 5678" value={newPhone} onChange={setNewPhone} autoComplete="off" />
                        </FormField>
                    </div>
                    <p className="ui-hint">Podrá iniciar sesión con su correo o con su teléfono: indica al menos uno (o los dos).</p>

                    <FormField label="Contraseña" htmlFor="tm-pass" hint="Mínimo 6 caracteres. El empleado puede cambiarla después.">
                        <Input id="tm-pass" type="password" placeholder="Contraseña inicial" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
                    </FormField>

                    <FormField label={`Rol en ${businessName || 'el negocio'}`} htmlFor="tm-role" hint={ROLE_HELP[newRole]}>
                        <Select id="tm-role" value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}>
                            {ROLES_INVITABLE.map(role => (
                                <option key={role} value={role}>{ROLES_DISPLAY[role]}</option>
                            ))}
                        </Select>
                    </FormField>
                    {hasBranches && branchSelect('tm-branch', newBranch, setNewBranch)}
                    <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                </form>
            </Modal>

            {/* Editar persona */}
            <Modal
                open={!!editingMember}
                onClose={() => setEditingMember(null)}
                title="Editar empleado"
                description={editingMember ? `${getMemberName(editingMember)} · ${ROLES_DISPLAY[editingMember.role]}` : undefined}
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setEditingMember(null)} disabled={savingEdit}>Cancelar</Button>
                        <Button variant="primary" onClick={handleSaveEdit} loading={savingEdit} disabled={!editName.trim()}>Guardar cambios</Button>
                    </>
                }
            >
                <form className="ui-form" onSubmit={(e) => { e.preventDefault(); handleSaveEdit() }}>
                    {editError && <InlineAlert tone="danger">{editError}</InlineAlert>}

                    <FormField label="Nombre completo" htmlFor="tm-edit-name">
                        <Input id="tm-edit-name" value={editName} onChange={(e) => setEditName(e.target.value)} autoComplete="off" data-autofocus />
                    </FormField>

                    <div className="ui-form-row">
                        <FormField label="Correo" htmlFor="tm-edit-email" hint={editingMember && !editingMember.email ? 'Esta cuenta entra con su teléfono. Si agregas un correo, entrará con él.' : undefined}>
                            <Input id="tm-edit-email" type="email" placeholder="correo@ejemplo.com" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} autoComplete="off" />
                        </FormField>
                        <FormField label="Teléfono" htmlFor="tm-edit-phone" hint={editingMember && !editingMember.email ? 'Si lo cambias, cambia con lo que entra.' : undefined}>
                            <PhoneInput id="tm-edit-phone" placeholder="55 1234 5678" value={editPhone} onChange={setEditPhone} autoComplete="off" />
                        </FormField>
                    </div>

                    <FormField label="Nueva contraseña" htmlFor="tm-edit-pass" optional hint="Déjala vacía para no cambiarla. Mínimo 6 caracteres.">
                        <Input id="tm-edit-pass" type="password" placeholder="Escribe una contraseña nueva" value={editPassword} onChange={(e) => setEditPassword(e.target.value)} autoComplete="new-password" />
                    </FormField>

                    <FormField label="Rol" htmlFor="tm-edit-role" hint={ROLE_HELP[editRole]}>
                        <Select id="tm-edit-role" value={editRole} onChange={(e) => setEditRole(e.target.value as Role)}>
                            {ROLES_INVITABLE.map(role => (
                                <option key={role} value={role}>{ROLES_DISPLAY[role]}</option>
                            ))}
                        </Select>
                    </FormField>
                    {hasBranches && branchSelect('tm-edit-branch', editBranch, setEditBranch)}
                    <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                </form>
            </Modal>

            <LimitReachedModal
                open={showLimitModal}
                onClose={() => setShowLimitModal(false)}
                type="users"
                info={limitInfo}
                showPlanLink={currentUserRole === 'OWNER'}
            />
        </Page>
    )
}
