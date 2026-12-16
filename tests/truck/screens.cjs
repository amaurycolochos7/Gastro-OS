/* eslint-disable @typescript-eslint/no-require-imports -- playwright-core se resuelve con NODE_PATH, solo en pruebas */
// Capturas antes (punto de venta) y después (Mi fila) con la misma semilla, y revisión de cada pantalla:
// sin desplazamiento lateral, acción principal alcanzable y controles de 44 px o más.
//   OUT=carpeta [BEFORE_URL=http://127.0.0.1:3201] node tests/truck/screens.cjs
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const OUT = process.env.OUT
if (!OUT) throw new Error('Falta OUT')
const SIZES = [[360, 800], [390, 844], [768, 1024], [1024, 704], [1024, 768], [1440, 900]]
const problems = []

;(async () => {
    const { psql } = await import('file://' + path.resolve(__dirname, '../../docker/local/env.mjs'))
    const reset = () => {
        psql('delete from payments; delete from order_items; delete from orders; delete from cash_movements; delete from cash_registers;')
        execFileSync(process.execPath, [path.join(__dirname, 'scenario.mjs')], { stdio: 'ignore' })
    }
    const phase = process.env.BEFORE_URL ? 'antes' : 'despues'
    if (process.env.BEFORE_URL) process.env.APP_URL = process.env.BEFORE_URL
    const T = require('./lib.cjs')
    const browser = await T.launch()
    for (const [w, h] of SIZES) {
        reset()
        const dir = path.join(OUT, phase, `${w}x${h}`)
        fs.mkdirSync(dir, { recursive: true })
        const { ctx, page } = await T.session(browser, { viewport: { width: w, height: h }, truck: phase === 'despues' })
        const phone = w < 700
        const shot = async (name) => {
            await T.sleep(500)
            await page.screenshot({ path: path.join(dir, name + '.png') })
            if (phase === 'antes') return
            const found = await page.evaluate(() => {
                const out = []
                if (document.documentElement.scrollWidth > window.innerWidth + 1) out.push('desplazamiento lateral')
                for (const b of document.querySelectorAll('.tk button, .tk-bar button, .tk-bar a')) {
                    const r = b.getBoundingClientRect()
                    if (r.width && r.height && r.height < 43.5) out.push(`bajo (${Math.round(r.height)} px): ${b.textContent.trim().slice(0, 30)}`)
                }
                for (const b of document.querySelectorAll('.tk-main')) {
                    b.scrollIntoView({ block: 'nearest' })
                    const r = b.getBoundingClientRect()
                    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
                    if (r.width && (r.bottom > window.innerHeight + 1 || !b.contains(hit))) out.push(`acción principal tapada: ${b.textContent.trim()}`)
                }
                return out
            })
            for (const p of new Set(found)) problems.push(`${w}x${h} ${name}: ${p}`)
        }
        const addSofia = async (tile) => {
            for (const p of ['Doble queso', 'Papas a la francesa', 'Refresco 600 ml', 'Refresco 600 ml']) {
                await page.locator(tile, { hasText: p }).first().click()
                await T.sleep(180)
            }
        }
        if (phase === 'antes') {
            await page.goto(T.BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
            await page.locator('.pos-product-tile').first().waitFor()
            await shot('1-inicio')
            await addSofia('.pos-product-tile__main')
            await shot('2-pedido')
            await page.keyboard.press('F2')
            await shot('3-cobro')
        } else {
            await page.locator('.tk-row').first().waitFor()
            await shot('1-inicio')
            await page.locator('.tk-list__foot button').click()
            await addSofia('.tk-product')
            if (phone) { await shot('2a-carta'); await page.locator('.tk-phonebar button').first().click() }
            await page.getByPlaceholder('Nombre (opcional)').fill('Sofía')
            await shot('2-pedido')
            await page.locator('.tk-ticket__foot .tk-main').click()
            for (const k of ['3', '0', '0']) await page.locator('.tk-keys button', { hasText: k }).click()
            await shot('3-cobro')
            await page.locator('.tk-pay__foot .tk-main').click()
            await page.locator('.tk-change').waitFor()
            await shot('4-cambio')
            await page.getByRole('button', { name: 'Cambio entregado' }).click()
            await page.locator('.tk-row').first().waitFor()
            await page.getByRole('button', { name: 'Reordenar' }).click()
            await shot('5-reordenar')
            await page.getByRole('button', { name: 'Volver a mi fila' }).click()
            await page.locator('.tk-row', { hasText: 'Memo' }).locator('.tk-row__main').click()
            await shot('6-listo-con-saldo')
            await page.goto(T.BASE + '/dashboard/cash', { waitUntil: 'networkidle' })
            await page.getByRole('button', { name: /Cerrar (turno|caja)/ }).first().click()
            await page.locator('.shift-pending').waitFor()
            await shot('7-corte')
        }
        for (const e of page.errors) problems.push(`${w}x${h}: ${e}`)
        await ctx.close()
    }
    await browser.close()
    console.log(problems.length ? problems.join('\n') : 'Sin problemas de disposición')
})()
