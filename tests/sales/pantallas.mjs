// Capturas de TODO el sistema como dueño y como cajero, en teléfono, tablet y escritorio.
// Uso: node tests/sales/local.mjs demo && node tests/sales/local.mjs ; SHOTS=<carpeta> node tests/sales/pantallas.mjs [tamaño] [rol]
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { BASE, sleep, launch, session } = require('./lib.cjs')

const SIZES = { telefono: [390, 844], vertical: [768, 1024], horizontal: [1024, 768], escritorio: [1440, 900] }
const PAGES = {
    owner: ['dashboard', 'dashboard/cash', 'dashboard/orders', 'dashboard/kitchen', 'dashboard/menu', 'dashboard/menu/recipes', 'dashboard/inventory',
        'dashboard/reports', 'dashboard/audit', 'dashboard/settings/business', 'dashboard/settings/branches', 'dashboard/settings/team',
        'dashboard/settings/printing', 'dashboard/settings/whatsapp', 'dashboard/settings/plan', 'dashboard/analytics', 'm/burgerclub'],
    cajero: ['dashboard/cash', 'dashboard/orders'],
}
const out = process.env.SHOTS || '.'
const [onlySize, onlyWho] = process.argv.slice(2)
const browser = await launch()
for (const [size, [width, height]] of Object.entries(SIZES)) {
    if (onlySize && onlySize !== 'todos' && size !== onlySize) continue
    for (const who of Object.keys(PAGES)) {
        if (onlyWho && who !== onlyWho) continue
        const { ctx, page } = await session(browser, { who, viewport: { width, height } })
        const shot = async (name) => {
            await sleep(600)
            await page.screenshot({ path: `${out}/${who}-${size}-${name}.png`, fullPage: !page.url().includes('/dashboard/pos') })
            const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
            if (wide > 1) console.log(who, size, name, `se desborda ${wide}px a lo ancho`)
        }
        const step = async (name, fn) => {
            try { await fn(); await shot(name) } catch (e) { console.log(who, size, name, e.message.split('\n')[0]); await page.screenshot({ path: `${out}/${who}-${size}-${name}-fallo.png` }) }
        }
        const dialog = page.getByRole('dialog').last()
        const t = page.locator('.pv-ticket')
        const sellTab = async (n) => { const b = page.locator('.pv-switch').getByRole('button', { name: new RegExp(`^${n}`) }); if (await b.isVisible()) await b.click() }
        await step('vender', async () => {})
        const add = async (name) => { await page.getByRole('button', { name: new RegExp(`^Agregar ${name},`) }).click(); await sleep(300) }
        const units = page.locator('.pv-menu .pv-units')
        await step('producto', async () => {
            await add('Grande'); await add('Grande')
            await units.getByRole('button', { name: 'Cambiar una' }).click()
            await units.getByRole('button', { name: 'Cebolla', exact: true }).click()
            await units.getByRole('button', { name: /^Tocino/ }).click()
        })
        await step('cuenta', async () => {
            await units.getByRole('button', { name: 'Listo' }).click()
            if (width < 700) await page.getByRole('button', { name: /^Ver pedido/ }).click()
            await page.getByLabel('Mesa o nombre').fill('Mari')
        })
        await step('cobrar', async () => {
            await t.getByRole('button', { name: /^Cobrar ahora/ }).click()
            await dialog.locator('.pay-confirm, input').first().waitFor()
        })
        await step('pedidos', async () => {
            await page.keyboard.press('Escape')
            await t.getByRole('button', { name: 'Borrar', exact: true }).click()
            await sellTab('Pedidos')
        })
        await step('mas', async () => { await page.locator('.pv-order').first().getByRole('button', { name: 'Más' }).click(); await dialog.waitFor() })
        await step('cambiar', async () => {
            await page.keyboard.press('Escape')
            await page.locator('.pv-order__info').first().click()
            await t.getByRole('heading', { name: /^Pedido / }).waitFor()
        })
        await step('menu', async () => {
            await t.getByRole('button', { name: 'Salir sin guardar' }).click()
            await page.locator('.pv-top').getByRole('button', { name: 'Menú' }).click()
            await sleep(500)
        })
        for (const path of PAGES[who]) {
            await step(path.replace(/^dashboard\/?/, '').replace(/\//g, '-') || 'inicio', async () => {
                await page.goto(`${BASE}/${path}`, { waitUntil: 'networkidle', timeout: 30000 })
            })
        }
        if (page.errors.length) console.log(who, size, page.errors)
        await ctx.close()
    }
}
await browser.close()
console.log('capturas en', out)
