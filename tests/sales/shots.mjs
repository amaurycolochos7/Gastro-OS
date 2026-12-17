// Capturas de las pantallas de venta en teléfono, tablet vertical/horizontal y escritorio.
// Uso: SHOTS=<carpeta> node tests/sales/shots.mjs  (base recién preparada: node tests/sales/local.mjs datos)
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { sleep, launch, session } = require('./lib.cjs')

const SIZES = { telefono: [390, 844], vertical: [768, 1024], horizontal: [1024, 768], escritorio: [1366, 768] }
const out = process.env.SHOTS || '.'
const browser = await launch()
for (const [size, [width, height]] of Object.entries(SIZES)) {
    const { ctx, page } = await session(browser, { viewport: { width, height } })
    const shot = async (name) => { await sleep(700); await page.screenshot({ path: `${out}/${size}-${name}.png` }) }
    const tab = (n) => page.locator('.sv-tabs').getByText(n, { exact: true }).click()
    const add = (n) => page.getByRole('button', { name: new RegExp(`^Agregar ${n},`) }).click()
    const t = page.locator('.sv-ticket')
    try {
    await add('Clásica'); await add('Doble queso'); await add('Nachos').catch(() => {})
    if (width < 800) { await shot('carta'); await page.getByRole('button', { name: /^Ver / }).click() }
    await page.getByLabel('Mesa o nombre').fill('Mari')
    await shot('vender')
    await t.getByRole('button', { name: 'Cobrar en efectivo' }).click()
    await shot('cobrar')
    await page.keyboard.press('Escape')
    await t.getByRole('button', { name: 'Borrar pedido' }).click()
    await tab('Pedidos'); await shot('pedidos')
    await page.locator('.sv-card').first().getByRole('button', { name: 'Modificar' }).click()
    await t.getByRole('button', { name: /^Cambiar / }).first().click()
    await page.getByRole('dialog').getByRole('button', { name: 'Quitar del pedido' }).click()
    if (width < 800) {
        await page.getByRole('button', { name: /^Agregar Hawaiana,/ }).waitFor().catch(() => page.getByRole('button', { name: /Agregar más|Volver a la carta|‹/ }).first().click())
    }
    await add('Hawaiana')
    if (width < 800) await page.getByRole('button', { name: /^Ver / }).click()
    await shot('modificar')
    await t.getByRole('button', { name: 'Salir sin guardar' }).click()
    await tab('Caja'); await page.waitForURL(/cash/); await shot('caja')
    } catch (e) { console.log(size, e.message.split('\n').slice(0, 4).join(' | ')); await shot('fallo') }
    if (page.errors.length) console.log(size, page.errors)
    await ctx.close()
}
await browser.close()
console.log('capturas en', out)
