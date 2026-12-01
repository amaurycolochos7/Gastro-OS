// Imprimir desde el navegador (POS, Órdenes). Si el negocio tiene el agente de impresión
// configurado, el ticket va a la cola y sale en la impresora de la computadora del negocio
// (aunque se cobre desde un celular). Si no, el que llama usa window.print() como antes.

export type PrintOutcome =
    | { mode: 'queued'; connected: boolean; message: string }
    | { mode: 'browser' }
    | { mode: 'error'; message: string }

export async function printOrderTicket(
    orderId: string,
    opts: { cash?: { received?: number; change?: number } } = {},
): Promise<PrintOutcome> {
    try {
        const r = await fetch(`/api/print/orders/${encodeURIComponent(orderId)}/ticket`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cash: opts.cash }),
        })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) return { mode: 'error', message: d.error || 'No se pudo mandar a imprimir' }
        if (!d.agent_configured) return { mode: 'browser' }
        return d.agent_connected
            ? { mode: 'queued', connected: true, message: 'Ticket enviado a la impresora' }
            : { mode: 'queued', connected: false, message: 'La impresora está desconectada: el ticket saldrá cuando se conecte (si pasa más de 1 hora, se cancela)' }
    } catch {
        return { mode: 'error', message: 'Sin conexión: no se pudo mandar a imprimir' }
    }
}

/** ¿Imprimir solo al cobrar? (ajuste de la pantalla Impresión). Si falla la consulta: no. */
export async function fetchAutoPrint(): Promise<{ autoPrint: boolean; agentConfigured: boolean; enabled: boolean }> {
    try {
        const r = await fetch('/api/print/settings', { cache: 'no-store' })
        if (!r.ok) return { autoPrint: false, agentConfigured: false, enabled: true }
        const d = await r.json()
        return { autoPrint: !!d.settings?.auto_print, agentConfigured: !!d.agent, enabled: d.settings?.enabled !== false }
    } catch {
        return { autoPrint: false, agentConfigured: false, enabled: true }
    }
}

/** Prender/apagar la impresión del negocio (ventas, admin o dueño). Al apagar se cancela lo que esperaba. */
export async function setPrintingEnabled(enabled: boolean): Promise<{ ok: true; enabled: boolean } | { ok: false; error: string }> {
    try {
        const r = await fetch('/api/print/enabled', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
        })
        const d = await r.json().catch(() => ({}))
        if (!r.ok) return { ok: false, error: d.error || 'No se pudo cambiar' }
        return { ok: true, enabled: d.enabled !== false }
    } catch {
        return { ok: false, error: 'Sin conexión: no se pudo cambiar' }
    }
}
