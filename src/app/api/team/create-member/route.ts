import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { createClient as createSessionClient } from '@/lib/supabase/server'
import { normalizePhone } from '@/lib/whatsapp/phone'

const ASSIGNABLE_ROLES = ['ADMIN', 'CASHIER', 'KITCHEN', 'INVENTORY']

// Lazy-init: se crea en runtime, no en build time
function getSupabaseAdmin() {
    return createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
        {
            auth: {
                autoRefreshToken: false,
                persistSession: false
            }
        }
    )
}

export async function POST(request: NextRequest) {
    try {
        const body = await request.json()
        const { name, email, password, role, businessId } = body
        // null / vacío = todas las sucursales
        const branchId: string | null = typeof body.branchId === 'string' && body.branchId ? body.branchId : null
        const phoneInput = typeof body.phone === 'string' ? body.phone.trim() : ''
        // El teléfono se guarda siempre como 10 dígitos para poder entrar con él.
        const phone: string | null = phoneInput ? normalizePhone(phoneInput) : null
        if (phoneInput && !phone) {
            return NextResponse.json({ error: 'El teléfono debe tener 10 dígitos.' }, { status: 400 })
        }

        // El middleware deja pasar /api sin sesión: aquí se comprueba que quien llama es el
        // DUEÑO activo de ese negocio. El creador sale de la sesión, nunca del cuerpo.
        const session = await createSessionClient()
        const { data: { user: caller } } = await session.auth.getUser()
        if (!caller) {
            return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
        }
        const { data: ownerMembership } = await session
            .from('business_memberships')
            .select('business_id')
            .eq('user_id', caller.id)
            .eq('business_id', businessId)
            .eq('role', 'OWNER')
            .eq('status', 'active')
            .maybeSingle()
        if (!ownerMembership) {
            return NextResponse.json({ error: 'Solo el dueño del negocio puede agregar empleados' }, { status: 403 })
        }
        if (!ASSIGNABLE_ROLES.includes(role)) {
            return NextResponse.json({ error: 'Rol no válido' }, { status: 400 })
        }
        const creatorUserId = caller.id
        const supabaseAdmin = getSupabaseAdmin()

        // La sucursal tiene que ser de este negocio.
        if (branchId) {
            const { data: br } = await supabaseAdmin.from('branches').select('id').eq('id', branchId).eq('business_id', businessId).maybeSingle()
            if (!br) return NextResponse.json({ error: 'Esa sucursal no existe en tu negocio' }, { status: 400 })
        }

        // Validaciones basicas
        if (!name || !password || !role || !businessId) {
            return NextResponse.json(
                { error: 'Faltan campos requeridos' },
                { status: 400 }
            )
        }

        if (typeof password !== 'string' || password.length < 6) {
            return NextResponse.json({ error: 'La contraseña debe tener al menos 6 caracteres' }, { status: 400 })
        }

        if (!email && !phone) {
            return NextResponse.json(
                { error: 'Se requiere email o telefono' },
                { status: 400 }
            )
        }

        if (phone) {
            const { data: takenBy } = await supabaseAdmin.rpc('user_id_for_phone', { p_phone: phone })
            if (takenBy) {
                return NextResponse.json({ error: 'Ese teléfono ya tiene una cuenta. Usa otro, o pide a esa persona que entre con su cuenta.' }, { status: 400 })
            }
        }

        // Crear el usuario con el admin client (sin verificacion de email)
        const { data: newUser, error: createError } = await supabaseAdmin.auth.admin.createUser({
            email: email || `${phone}@phone.local`,
            phone: phone || undefined,
            password,
            email_confirm: true, // Skip email verification
            phone_confirm: true, // Skip phone verification
            user_metadata: {
                full_name: name,
                phone: phone || null,
                created_by: creatorUserId
            }
        })

        if (createError) {
            console.error('Error creating user:', createError)
            const raw = createError.message || ''
            const error = /already|registered|exists/i.test(raw)
                ? 'Ese correo o teléfono ya tiene una cuenta. Usa otro, o pide a esa persona que entre con su cuenta.'
                : /password/i.test(raw) ? 'La contraseña no es válida. Usa al menos 6 caracteres.'
                    : 'No se pudo crear la cuenta. Revisa los datos e intenta de nuevo.'
            return NextResponse.json({ error }, { status: 400 })
        }

        // Crear la membresia del negocio
        const { error: membershipError } = await supabaseAdmin
            .from('business_memberships')
            .insert({
                user_id: newUser.user.id,
                business_id: businessId,
                role,
                branch_id: branchId,
                status: 'active',
                invited_email: email || null
            })

        if (membershipError) {
            // Si falla la membresia, eliminar el usuario creado
            await supabaseAdmin.auth.admin.deleteUser(newUser.user.id)
            console.error('Error creating membership:', membershipError)
            return NextResponse.json(
                { error: /l[ií]mite/i.test(membershipError.message || '') ? membershipError.message : 'No se pudo asignar el rol. Intenta de nuevo.' },
                { status: 400 }
            )
        }

        return NextResponse.json({
            success: true,
            user: {
                id: newUser.user.id,
                email: newUser.user.email,
                name
            }
        })

    } catch (error) {
        console.error('Server error:', error)
        return NextResponse.json(
            { error: 'Error del servidor' },
            { status: 500 }
        )
    }
}
