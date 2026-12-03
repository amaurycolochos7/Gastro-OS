// Next.js llama a register() una vez al arrancar el servidor.
// Aquí se arranca el worker que manda los avisos de WhatsApp (src/lib/whatsapp/worker.ts)
// y la sincronización del bot conversacional (src/lib/whatsapp/chatbot/sync.ts).
// Para apagarlos sin tocar código: WA_WORKER=off.
// El código de Node va dentro del «if» positivo: así webpack lo quita al compilar la parte Edge.
export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.WA_WORKER !== 'off') {
        const { startWaWorker } = await import('./lib/whatsapp/worker')
        startWaWorker()
        const { startBotSync } = await import('./lib/whatsapp/chatbot/sync')
        startBotSync()
    }
}
