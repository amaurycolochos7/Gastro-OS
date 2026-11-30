import { NextResponse } from 'next/server'
import { getSettings, jsonError, requireMember } from '@/lib/print/server'
import { buildTicketDoc, resolvePrintSettings, sampleTicketInput, toPlainText } from '@/lib/print/ticket'

export const dynamic = 'force-dynamic'

/**
 * Ticket de ejemplo para la vista previa de ajustes. Acepta ajustes sin guardar por query
 * (?s=<json>) para que la vista previa cambie mientras se edita.
 */
export async function GET(request: Request) {
    const member = await requireMember()
    if (!member) return jsonError('No autorizado', 401)
    let settings = await getSettings(member.businessId)
    const draft = new URL(request.url).searchParams.get('s')
    if (draft) {
        try { settings = resolvePrintSettings({ ...settings, ...JSON.parse(draft) }) } catch { /* se ignora */ }
    }
    const doc = buildTicketDoc(sampleTicketInput(settings, member.businessName), { accents: true })
    return NextResponse.json({ text: toPlainText(doc), cols: doc.cols })
}
