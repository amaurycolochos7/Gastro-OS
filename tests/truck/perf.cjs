/* eslint-disable @typescript-eslint/no-require-imports -- playwright-core se resuelve con NODE_PATH, solo en pruebas */
// Compara Punto de venta y «Mi fila» con 40 pedidos, 1024×704 y CPU ×4: arranque, toque en un producto
// y llegada de un cambio hecho en otro equipo. 3 tandas alternadas de 7 muestras.
// Requiere la base recién sembrada + tests/truck/scenario.mjs --vacio y la app (build de producción) local.
const path = require('path')
const T = require('./lib.cjs')

const median = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)]
const summary = (a) => {
    const s = a.slice().sort((x, y) => x - y)
    return `${Math.round(median(s))} ms (p25 ${Math.round(s[Math.floor(s.length * 0.25)])}, p75 ${Math.round(s[Math.floor(s.length * 0.75)])}, n=${s.length})`
}

;(async () => {
    const { psql } = await import('file://' + path.resolve(__dirname, '../../docker/local/env.mjs'))
    const A = psql("select id from businesses where name='La Brasa'").trim()
    psql(`delete from payments; delete from order_items; delete from orders; delete from cash_registers;
      insert into cash_registers(business_id,branch_id,status,opened_by,opening_amount)
        select '${A}', id, 'open', (select id from auth.users where email='cajero@demo.test'), 500 from branches where business_id='${A}' and is_default;
      insert into orders(business_id,branch_id,folio,status,service_type,customer_name,table_number,subtotal_snapshot,total_snapshot,created_by,created_at,queue_at,call_number,tracks_prep)
        select '${A}', b.id, 'GOS-'||lpad(g::text,6,'0'), 'OPEN', 'takeaway', 'Cliente '||g, 'Cliente '||g, 95, 95,
               (select id from auth.users where email='cajero@demo.test'), now()-((60-g)||' seconds')::interval, now()-((60-g)||' seconds')::interval, g, true
        from branches b, generate_series(1,40) g where b.business_id='${A}' and b.is_default;
      insert into order_items(order_id,business_id,product_id,name_snapshot,price_snapshot,quantity)
        select o.id, o.business_id, p.id, p.name, 95, 1 from orders o join products p on p.business_id=o.business_id and p.name='Clásica' and p.deleted_at is null;`)

    const browser = await T.launch()
    const modes = {
        'Punto de venta': { truck: false, url: '/dashboard/pos', ready: '.pos-product-tile', tile: '.pos-product-tile__main', mark: '.pos-product-tile__qty' },
        'Mi fila': { truck: true, url: '/dashboard/truck', ready: '.tk-row', tile: '.tk-product', mark: '.tk-product__qty' },
    }
    const out = { 'Punto de venta': { arranque: [], toque: [] }, 'Mi fila': { arranque: [], toque: [], cambio: [] } }
    for (let round = 0; round < 3; round++) {
        for (const [name, m] of Object.entries(modes)) {
            const { ctx, page } = await T.session(browser, { viewport: { width: 1024, height: 704 }, truck: m.truck })
            const cdp = await ctx.newCDPSession(page)
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
            for (let i = 0; i < 7; i++) {
                await page.goto('about:blank')
                const t0 = Date.now()
                await page.goto(T.BASE + m.url)
                await page.locator(m.ready).first().waitFor({ timeout: 60000 })
                out[name].arranque.push(Date.now() - t0)
                await page.waitForLoadState('networkidle')
                if (m.truck) {
                    // Cambio hecho «en otro equipo»: cuánto tarda en verse (aviso en vivo).
                    const label = `Vivo ${round}-${i}`
                    const seen = page.locator('.tk-row__name', { hasText: label }).first().waitFor({ timeout: 30000 })
                    const t1 = Date.now()
                    psql(`update orders set customer_name='${label}', table_number='${label}', updated_at=now() where call_number=${i + 1};`)
                    const sql = Date.now() - t1
                    await seen
                    out[name].cambio.push(Date.now() - t1 - sql)
                    await page.locator('.tk-list__foot button').click()
                    await page.locator(m.tile).first().waitFor()
                }
                // Del toque a ver la cantidad marcada, medido dentro de la página.
                out[name].toque.push(await page.evaluate(({ tile, mark }) => new Promise((resolve) => {
                    const button = document.querySelector(tile)
                    const t = performance.now()
                    const done = () => requestAnimationFrame(() => resolve(performance.now() - t))
                    if (document.querySelector(mark)) return done()
                    new MutationObserver((_, o) => { if (document.querySelector(mark)) { o.disconnect(); done() } }).observe(document.body, { childList: true, subtree: true })
                    button.click()
                }), { tile: m.tile, mark: m.mark }))
                // Sin borrador para la siguiente muestra.
                await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('draft')).forEach((k) => localStorage.removeItem(k)))
            }
            await ctx.close()
        }
    }
    await browser.close()
    for (const [name, m] of Object.entries(out)) for (const [k, v] of Object.entries(m)) console.log(`${name} · ${k}: ${summary(v)}`)
})()
