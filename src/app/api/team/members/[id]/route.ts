import { NextResponse } from 'next/server'
import { getSessionMember } from '@/lib/auth/member'
import { createAdminClient } from '@/lib/supabase/admin'
import { normalizePhone } from '@/lib/whatsapp/phone'

export const dynamic = 'force-dynamic'

const ASSIGNABLE_ROLES = ['ADMIN', 'CASHIER', 'KITCHEN', 'INVENTORY']
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE_LOCAL = '@phone.local'

type Ctx = { params: Promise<{ id: string }> }

/**
 * Antes el dueño editaba y quitaba empleados desde el navegador con `business_memberships`, pero la
 * política de acceso de esa tabla solo deja ver la fila propia: el UPDATE no encontraba la fila,
 * no daba error y la pantalla decía "listo" sin cambiar nada. Todo pasa ahora por aquí, con el
 * servidor, después de comprobar que quien llama es el DUEÑO de ese negocio.
 */
async function loadTarget(id: string) {
    const me = await getSessionMember()
    if (!me) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
    if (me.role !== 'OWNER') return { error: NextResponse.json({ error: 'Solo el dueño puede gestionar el equipo' }, { status: 403 }) }

    const db = createAdminClient()
    // Siempre filtrado por el negocio del dueño: no se puede tocar a nadie de otro negocio.
    const { data: member } = await db
        .from('business_memberships')
        .select('id, user_id, role, business_id')
        .eq('id', id)
        .eq('business_id', me.businessId)
        .is('deleted_at', null)
        .maybeSingle()
    if (!member) return { error: NextResponse.json({ error: 'No encontré a esa persona en tu equipo.' }, { status: 404 }) }
    if (member.role === 'OWNER' || member.user_id === me.userId) {
        return { error: NextResponse.json({ error: 'La cuenta del dueño no se edita ni se quita desde aquí.' }, { status: 403 }) }
    }
    return { me, db, member }
}

function authError(message: string): string {
    if (/already|registered|exists|duplicate|taken/i.test(message)) return 'Ese correo o teléfono ya está en otra cuenta. Usa otro.'
    if (/password/i.test(message)) return 'La contraseña no es válida. Usa al menos 6 caracteres.'
    if (/email/i.test(message)) return 'El correo no es válido.'
    return 'No se pudo guardar el cambio. Intenta de nuevo.'
}

/** Cambia nombre, correo, teléfono, contraseña y/o rol. Solo se tocan los campos que lleguen. */
export async function PATCH(request: Request, ctx: Ctx) {
    const { id } = await ctx.params
    const t = await loadTarget(id)
    if ('error' in t) return t.error
    const { db, member } = t

    const body = await request.json().catch(() => ({})) as Record<string, unknown>
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined)
    const name = str(body.name)
    const email = str(body.email)?.toLowerCase()
    const phoneRaw = str(body.phone)
    const password = typeof body.password === 'string' ? body.password : undefined
    const role = str(body.role)
    // branchId: undefined = no cambia; null = todas las sucursales; uuid = solo esa sucursal.
    const branchId = body.branchId === null ? null : (typeof body.branchId === 'string' && body.branchId ? body.branchId : undefined)

    if (name !== undefined && (name.length < 2 || name.length > 80)) return NextResponse.json({ error: 'Escribe el nombre completo (2 a 80 letras).' }, { status: 400 })
    if (email !== undefined && email !== '' && !EMAIL_RE.test(email)) return NextResponse.json({ error: 'El correo no es válido.' }, { status: 400 })
    if (password !== undefined && password !== '' && password.length < 6) return NextResponse.json({ error: 'La contraseña debe tener al menos 6 caracteres.' }, { status: 400 })
    if (role !== undefined && !ASSIGNABLE_ROLES.includes(role)) return NextResponse.json({ error: 'Rol no válido.' }, { status: 400 })
    if (typeof branchId === 'string') {
        const { data: br } = await db.from('branches').select('id').eq('id', branchId).eq('business_id', member.business_id).maybeSingle()
        if (!br) return NextResponse.json({ error: 'Esa sucursal no existe en tu negocio.' }, { status: 400 })
    }
    let phone: string | undefined
    if (phoneRaw !== undefined && phoneRaw !== '') {
        phone = normalizePhone(phoneRaw) ?? undefined
        if (!phone) return NextResponse.json({ error: 'El teléfono debe tener 10 dígitos.' }, { status: 400 })
    }

    if (phone) {
        const { data: takenBy } = await db.rpc('user_id_for_phone', { p_phone: phone })
        if (typeof takenBy === 'string' && takenBy !== member.user_id) {
            return NextResponse.json({ error: 'Ese teléfono ya está en otra cuenta. Usa otro.' }, { status: 400 })
        }
    }

    const { data: current, error: getErr } = await db.auth.admin.getUserById(member.user_id)
    const user = current?.user
    if (getErr || !user) return NextResponse.json({ error: 'No encontré la cuenta de esa persona.' }, { status: 404 })

    const meta = (user.user_metadata || {}) as Record<string, unknown>
    const phoneOnly = !!user.email && user.email.endsWith(PHONE_LOCAL)

    const attrs: Record<string, unknown> = {}
    const newMeta: Record<string, unknown> = { ...meta }
    let metaChanged = false

    if (name !== undefined && name !== meta.full_name) { newMeta.full_name = name; metaChanged = true }
    if (phone !== undefined && phone !== (meta.phone ?? user.phone ?? null)) {
        newMeta.phone = phone; metaChanged = true
        attrs.phone = phone
        attrs.phone_confirm = true
        // Las cuentas que entran solo con teléfono usan "<teléfono>@phone.local" como correo interno.
        if (phoneOnly && !(email && email !== '')) attrs.email = `${phone}${PHONE_LOCAL}`
    }
    if (email !== undefined && email !== '' && email !== (user.email || '').toLowerCase()) {
        attrs.email = email
    }
    if (attrs.email) attrs.email_confirm = true
    if (password) attrs.password = password
    if (metaChanged) attrs.user_metadata = newMeta

    if (Object.keys(attrs).length > 0) {
        const { error } = await db.auth.admin.updateUserById(member.user_id, attrs)
        if (error) {
            console.error('team PATCH updateUserById:', error.message)
            return NextResponse.json({ error: authError(error.message || '') }, { status: 400 })
        }
    }

    const memberUpdate: Record<string, unknown> = {}
    if (role !== undefined && role !== member.role) memberUpdate.role = role
    if (branchId !== undefined) memberUpdate.branch_id = branchId
    if (typeof attrs.email === 'string' && !attrs.email.endsWith(PHONE_LOCAL)) memberUpdate.invited_email = attrs.email
    if (Object.keys(memberUpdate).length > 0) {
        const { error } = await db.from('business_memberships').update(memberUpdate).eq('id', member.id).eq('business_id', member.business_id)
        if (error) {
            console.error('team PATCH membership:', error.message)
            return NextResponse.json({ error: 'Se guardaron los datos, pero no se pudo cambiar el rol o la sucursal. Intenta de nuevo.' }, { status: 500 })
        }
    }

    return NextResponse.json({ ok: true, changed: Object.keys(attrs).length > 0 || Object.keys(memberUpdate).length > 0 })
}

/**
 * Quita el acceso. Se BORRA la membresía (no solo se marca "desactivada"): las políticas de acceso
 * a los datos del negocio se apoyan en que la fila exista. Si la cuenta la creó este dueño y la
 * persona no está en ningún otro negocio, además se bloquea la cuenta y se libera su correo/teléfono
 * (su historial —ventas, turnos— se conserva) para poder volver a agregarla después.
 */
export async function DELETE(_req: Request, ctx: Ctx) {
    const { id } = await ctx.params
    const t = await loadTarget(id)
    if ('error' in t) return t.error
    const { me, db, member } = t

    const { data: current } = await db.auth.admin.getUserById(member.user_id)
    const user = current?.user

    const { error: delErr } = await db.from('business_memberships').delete().eq('id', member.id).eq('business_id', member.business_id)
    if (delErr) {
        console.error('team DELETE membership:', delErr.message)
        return NextResponse.json({ error: 'No se pudo quitar el acceso. Intenta de nuevo.' }, { status: 500 })
    }

    let accountClosed = false
    try {
        const meta = (user?.user_metadata || {}) as Record<string, unknown>
        const { count } = await db.from('business_memberships').select('id', { count: 'exact', head: true }).eq('user_id', member.user_id)
        if (user && meta.created_by === me.userId && (count ?? 0) === 0) {
            const { error } = await db.auth.admin.updateUserById(member.user_id, {
                email: `removed-${member.user_id}@removed.invalid`,
                ban_duration: '876000h',
                user_metadata: { ...meta, removed_at: new Date().toISOString(), previous_email: user.email ?? null, previous_phone: meta.phone ?? user.phone ?? null },
            })
            if (error) throw error
            accountClosed = true
            // Libera el teléfono de la cuenta (mejor esfuerzo: no es crítico).
            await db.auth.admin.updateUserById(member.user_id, { phone: '' }).catch(() => undefined)
        }
    } catch (e) {
        // El acceso ya quedó retirado; solo no se pudo liberar el correo.
        console.error('team DELETE close account:', (e as Error).message)
    }

    return NextResponse.json({ ok: true, accountClosed })
}
