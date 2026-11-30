// Next.js llama a register() una vez al arrancar el servidor.
// Aquí se arranca el worker que manda los avisos de WhatsApp (src/lib/whatsapp/worker.ts).
// Para apagarlo sin tocar código: WA_WORKER=off.
export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs' || process.env.WA_WORKER === 'off') return
    const { startWaWorker } = await import('./lib/whatsapp/worker')
    startWaWorker()
}
