import { NextResponse } from 'next/server'
import { QueueFullError, enqueue, getSettings, jsonError, requireMember } from '@/lib/print/server'
import { buildTestDoc } from '@/lib/print/ticket'

export const dynamic = 'force-dynamic'

/** Ticket de prueba (dueño o admin). */
export async function POST() {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    if (!member.isAdmin) return jsonError('Solo el dueño o un administrador puede imprimir la prueba', 403)
    const settings = await getSettings(member.businessId)
    try {
        const result = await enqueue({
            member, kind: 'test', doc: buildTestDoc(settings, member.businessName), settings, title: 'Ticket de prueba', copies: 1,
        })
        return NextResponse.json(result, { status: 201 })
    } catch (e) {
        if (e instanceof QueueFullError) return jsonError(e.message, 429)
        return jsonError((e as Error).message, 500)
    }
}
