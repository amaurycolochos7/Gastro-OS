// Mide POS y Cocina en la app LOCAL: carga, peticiones, respuesta al toque y costo de cada aviso en vivo.
// Uso: APP_URL=... node tests/perf/measure.cjs  (CPU frenada ×4 para parecerse a una tableta modesta)
const { chromium } = require('playwright-core')
const path = require('path')
const BASE = process.env.APP_URL || 'http://127.0.0.1:3200'
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(BASE)) throw new Error('Solo contra la app local')
const RUNS = Number(process.env.RUNS || 5)
const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
    const h = await import('file://' + path.resolve(__dirname, '../db/helpers.mjs'))
    const w = await h.world()
    const cashier = await h.as('cajero')
    // 40 cuentas abiertas (una sola vez)
    const have = (await h.one(h.service.from('orders').select('id').eq('business_id', w.A).in('status', ['OPEN', 'IN_PREP', 'READY']))).length
    for (let i = have; i < 40; i++) await h.makeOrder(cashier, w.A, w.mainA, [w.horchata, w.soda])
    await h.register(cashier, w.A, w.mainA)

    const browser = await chromium.launch({ channel: 'msedge', headless: true })
    const out = {}
    for (const [who, url, ready] of [['cajero', '/dashboard/pos', '.pos-sidebar-card'], ['cocina', '/dashboard/kitchen', '.kds-ticket']]) {
        const ctx = await browser.newContext({ viewport: { width: 1024, height: 704 }, hasTouch: true, locale: 'es-MX', serviceWorkers: 'block' })
        const page = await ctx.newPage()
        await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
        await page.fill('input[type="email"]', who + '@demo.test')
        await page.fill('input[type="password"]', 'Demo1234!')
        await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 }), page.click('button[type="submit"]')])
        const cdp = await ctx.newCDPSession(page)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
        let data = 0, bytes = 0, js = 0
        page.on('request', (r) => { if (r.url().includes(':56321/rest/') || r.url().includes('/api/')) data++ })
        page.on('requestfinished', async (r) => { try { const s = await r.sizes(); const n = Math.max(0, s.responseBodySize); if (r.url().endsWith('.js')) js += n; else bytes += n } catch { /* cerrada */ } })
        const load = [], requests = [], kb = [], jsKb = []
        for (let i = 0; i < RUNS; i++) {
            data = 0; bytes = 0; js = 0
            const t = Date.now()
            await page.goto(BASE + url, { waitUntil: 'commit' })
            await page.locator(ready).first().waitFor({ state: 'attached', timeout: 30000 })
            load.push(Date.now() - t)
            await sleep(2000)
            requests.push(data); kb.push(Math.round(bytes / 1024)); jsKb.push(Math.round(js / 1024))
        }
        const r = { cargaMs: median(load), peticionesDatos: median(requests), datosKB: median(kb), jsPrimeraCargaKB: jsKb[0] }
        await sleep(3000)
        // Un cambio en una orden (aviso en vivo): cuántas lecturas provoca y cuánto tarda en verse.
        const counts = [], seen = [], evKb = []
        for (let i = 0; i < RUNS; i++) {
            const label = `Mesa ${who} ${i} ${Date.now() % 100000}`
            const [o] = await h.one(h.service.from('orders').select('id').eq('business_id', w.A).eq('status', 'OPEN').order('created_at', { ascending: who === 'cocina' }).limit(1))
            // La página anota cuándo apareció (sin el sondeo de Playwright, que redondea a cientos de ms).
            await page.evaluate((l) => {
                window.__seen = 0
                const m = new MutationObserver(() => { if (document.body.textContent.indexOf(l) >= 0) { window.__seen = Date.now(); m.disconnect() } })
                m.observe(document.body, { subtree: true, childList: true, characterData: true })
            }, label)
            data = 0; bytes = 0
            const t = Date.now()
            await h.one(h.service.from('orders').update({ table_number: label }).eq('id', o.id))
            await sleep(3000)
            const at = await page.evaluate(() => window.__seen)
            seen.push(at ? at - t : -1)
            await sleep(1500)
            counts.push(data); evKb.push(Math.round(bytes / 102.4) / 10)
        }
        r.lecturasPorAviso = median(counts)
        r.kbPorAviso = median(evKb)
        r.avisoVisibleMs = median(seen.filter((x) => x >= 0))
        r.avisosVistos = `${seen.filter((x) => x >= 0).length}/${RUNS}`
        if (who === 'cajero') {
            const taps = []
            for (let i = 0; i < 10; i++) {
                taps.push(await page.evaluate(() => new Promise((res) => {
                    const btn = Array.from(document.querySelectorAll('.pos-product-grid *')).find((e) => e.textContent === 'Refresco' && !e.children.length)
                    const box = document.querySelector('.pos-order-items')
                    const t = performance.now()
                    new MutationObserver((_, o) => { o.disconnect(); requestAnimationFrame(() => res(performance.now() - t)) })
                        .observe(box, { subtree: true, childList: true, characterData: true })
                    btn.click()
                })))
                await sleep(200)
            }
            r.toqueMs = Math.round(median(taps))
        }
        out[who === 'cajero' ? 'pos' : 'cocina'] = r
        await ctx.close()
    }
    console.log(JSON.stringify(out))
    await browser.close()
    process.exit(0)
})()
