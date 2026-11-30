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
import { FormField, Input, Select } from '@/components/ui/Field'
import { Badge, EmptyState, InlineAlert, LoadingState, StatusIndicator, StatusTone } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Overlay'
import { useToast } from '@/components/ui/Toast'

interface TeamMember {
    id: string
    user_id: string | null
    role: Role
    status: 'pending' | 'active' | 'disabled'
    invited_email: string | null
    created_at: string
    // Datos del usuario (joined)
    user?: {
        email: string
        raw_user_meta_data?: { full_name?: string }
    }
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
    CASHIER: 'Crea órdenes, cobra y usa la caja.',
    KITCHEN: 'Solo ve la pantalla de cocina.',
    INVENTORY: 'Gestiona el inventario.',
}

// MAX_USERS_V1 removed — now using checkLimit() from limits.ts

export default function TeamPage() {
    const { businessId, businessName, role: currentUserRole, userId } = useBusiness()
    const { confirm, alert } = useDialog()
    const [members, setMembers] = useState<TeamMember[]>([])
    const [loading, setLoading] = useState(true)
    const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null)

    // Modal crear empleado
    const [showCreateModal, setShowCreateModal] = useState(false)
    const [newName, setNewName] = useState('')
    const [newEmail, setNewEmail] = useState('')
    const [newPhone, setNewPhone] = useState('')
    const [newPassword, setNewPassword] = useState('')
    const [newRole, setNewRole] = useState<Role>('CASHIER')
    const [creating, setCreating] = useState(false)
    const [createError, setCreateError] = useState<string | null>(null)

    // Modal cambiar rol
    const [editingMember, setEditingMember] = useState<TeamMember | null>(null)
    const [editRole, setEditRole] = useState<Role>('CASHIER')
    const [savingRole, setSavingRole] = useState(false)


    const supabase = createClient()
    const toast = useToast()
    const isOwner = currentUserRole === 'OWNER'

    // Obtener email del usuario actual
    useEffect(() => {
        const fetchCurrentUser = async () => {
            const { data: { user } } = await supabase.auth.getUser()
            if (user?.email) {
                setCurrentUserEmail(user.email)
            }
        }
        fetchCurrentUser()
    }, [supabase])

    const loadTeam = useCallback(async () => {
        if (!businessId) return

        setLoading(true)

        // Cargar membresías (sin join a auth.users que no está permitido directamente)
        const { data } = await supabase
            .from('business_memberships')
            .select('*')
            .eq('business_id', businessId)
            .is('deleted_at', null)
            .order('created_at')

        setMembers(data || [])
        setLoading(false)
    }, [businessId, supabase])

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

        // Verificar que no exista ya (por email)
        if (newEmail) {
            const exists = members.some(m =>
                m.invited_email?.toLowerCase() === newEmail.toLowerCase() ||
                (m.user && m.user.email?.toLowerCase() === newEmail.toLowerCase())
            )
            if (exists) {
                setCreateError('Este email ya está en tu equipo')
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
                    name: newName,
                    email: newEmail || null,
                    phone: newPhone || null,
                    password: newPassword,
                    role: newRole,
                    businessId,
                    creatorUserId: userId
                })
            })

            const data = await response.json()

            if (!response.ok) {
                setCreateError(data.error || 'Error al crear empleado')
                setCreating(false)
                return
            }

            // Exito
            setShowCreateModal(false)
            setNewName('')
            setNewEmail('')
            setNewPhone('')
            setNewPassword('')
            setNewRole('CASHIER')
            loadTeam()

            await alert({
                title: 'Empleado agregado',
                message: `${newName} ya puede iniciar sesión con ${newEmail || newPhone}`,
                variant: 'success'
            })
        } catch (error) {
            console.error('Error:', error)
            setCreateError('Error de conexión')
        }

        setCreating(false)
    }


    const handleChangeRole = async () => {
        if (!editingMember) return

        setSavingRole(true)
        const { error } = await supabase
            .from('business_memberships')
            .update({ role: editRole })
            .eq('id', editingMember.id)
        setSavingRole(false)

        if (error) {
            toast.error('No se pudo cambiar el rol.')
            return
        }
        toast.success('Rol actualizado')
        setEditingMember(null)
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

        const memberName = member.invited_email || member.user?.email || 'esta persona'
        const confirmed = await confirm({
            title: 'Quitar acceso',
            message: `¿Quitar acceso a ${memberName}? Ya no podrá entrar al sistema.`,
            confirmText: 'Quitar acceso',
            variant: 'danger'
        })

        if (!confirmed) return

        // Soft delete (desactivar)
        const { error } = await supabase
            .from('business_memberships')
            .update({
                status: 'disabled',
                deleted_at: new Date().toISOString()
            })
            .eq('id', member.id)

        if (error) toast.error('No se pudo quitar el acceso.')
        else toast.success('Acceso retirado')
        loadTeam()
    }

    const handleResendInvite = async (member: TeamMember) => {
        // El reenvío no está implementado en el servidor: se informa con honestidad
        // (antes se mostraba "Invitación reenviada" sin enviar nada).
        await alert({
            title: 'Reenvío no disponible',
            message: `Todavía no es posible reenviar invitaciones. Comparte con ${member.invited_email || 'esta persona'} sus datos de acceso directamente.`,
            variant: 'primary'
        })
    }

    const getMemberEmail = (member: TeamMember) => {
        // Si es el usuario actual, usar su email
        if (member.user_id === userId && currentUserEmail) {
            return currentUserEmail
        }
        return member.user?.email || member.invited_email || 'Sin correo'
    }

    const getMemberName = (member: TeamMember) => {
        return member.user?.raw_user_meta_data?.full_name || getMemberEmail(member)
    }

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

    const visibleMembers = members.filter(m => m.status !== 'disabled')
    const activeCount = visibleMembers.length

    const memberActions = (member: TeamMember) => member.status === 'pending' ? (
        <Button size="sm" variant="secondary" onClick={() => handleResendInvite(member)}>Reenviar</Button>
    ) : member.role !== 'OWNER' ? (
        <>
            <Button size="sm" variant="secondary" onClick={() => { setEditingMember(member); setEditRole(member.role) }}>Cambiar rol</Button>
            <Button size="sm" variant="danger-tinted" onClick={() => handleRemoveAccess(member)}>Quitar</Button>
        </>
    ) : null

    return (
        <Page>
            <PageHeader
                title="Equipo"
                subtitle={`${businessName ? businessName + ' · ' : ''}${activeCount} ${activeCount === 1 ? 'persona' : 'personas'}`}
                actions={<Button variant="primary" leadingIcon="plus" onClick={() => { setCreateError(null); setShowCreateModal(true) }}>Agregar empleado</Button>}
            />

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
                    { key: 'status', header: 'Estado', render: (m) => <StatusIndicator tone={STATUS_DISPLAY[m.status].tone} label={STATUS_DISPLAY[m.status].label} /> },
                    { key: 'actions', header: <span className="sr-only">Acciones</span>, render: (m) => <span className="team-actions">{memberActions(m)}</span> },
                ]}
                renderMobile={(m) => (
                    <div className="ui-row team-row">
                        <span className="ui-row__icon"><Avatar name={getMemberName(m)} size="sm" /></span>
                        <span className="ui-row__main">
                            <span className="ui-row__title" style={{ display: 'block' }}>{getMemberName(m)}</span>
                            <span className="ui-row__subtitle" style={{ display: 'block' }}>{ROLES_DISPLAY[m.role]} · {STATUS_DISPLAY[m.status].label}</span>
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
                description="Entrará con su propio correo o teléfono y la contraseña que definas."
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
                            <Input id="tm-phone" type="tel" inputMode="tel" placeholder="55 1234 5678" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} autoComplete="off" />
                        </FormField>
                    </div>
                    <p className="ui-hint">Se usa el correo o el teléfono para iniciar sesión. Indica al menos uno.</p>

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
                    <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
                </form>
            </Modal>

            {/* Cambiar rol */}
            <Modal
                open={!!editingMember}
                onClose={() => setEditingMember(null)}
                size="sm"
                title="Cambiar rol"
                description={editingMember ? `${getMemberName(editingMember)} actualmente es ${ROLES_DISPLAY[editingMember.role]}.` : undefined}
                footer={
                    <>
                        <Button variant="secondary" onClick={() => setEditingMember(null)}>Cancelar</Button>
                        <Button variant="primary" onClick={handleChangeRole} loading={savingRole} disabled={!!editingMember && editRole === editingMember.role}>Guardar cambio</Button>
                    </>
                }
            >
                <FormField label="Nuevo rol" htmlFor="tm-edit-role" hint={ROLE_HELP[editRole]}>
                    <Select id="tm-edit-role" value={editRole} onChange={(e) => setEditRole(e.target.value as Role)} data-autofocus>
                        {ROLES_INVITABLE.map(role => (
                            <option key={role} value={role}>{ROLES_DISPLAY[role]}</option>
                        ))}
                    </Select>
                </FormField>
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
