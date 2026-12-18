// Apartado «Clientes» y direcciones al vender, contra la app LOCAL (node tests/sales/local.mjs demo + local.mjs).
// Uso: NODE_PATH=<carpeta con playwright-core> [SHOTS=carpeta] node tests/sales/customers.mjs
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { psql } from '../../docker/local/env.mjs'

const require = createRequire(import.meta.url)
const { sleep, launch, session } = require('./lib.cjs')
const q = (sql) => psql(sql).trim()
const SHOTS = process.env.SHOTS
const SIZES = { escritorio: { width: 1280, height: 800 }, tablet: { width: 768, height: 1024 }, telefono: { width: 375, height: 740 } }

const problems = []
async function shot(page, name) {
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (over > 0) problems.push(`${name}: desborda ${over}px`)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` })
}
async function until(fn, what) {
    for (let i = 0; i < 40; i++) { if (fn()) return; await sleep(300) }
    throw new Error(`No se cumplió: ${what}`)
}
const dialog = (page) => page.getByRole('dialog').last()
const saved = () => q("select c.name||'|'||a.address||'|'||coalesce(a.reference,'')||'|'||a.is_primary from customers c join customer_addresses a on a.customer_id=c.id where c.phone='9611234567' and a.admin_edited_at is not null")

const browser = await launch()
let failed = false
const step = async (name, fn) => {
    try { await fn(); console.log('✔', name) } catch (e) { failed = true; console.log('✖', name, '\n ', e.message) }
}

await step('el dueño busca, edita datos, escribe la dirección con referencias y ubicación', async () => {
    const { ctx, page } = await session(browser, { who: 'owner', viewport: SIZES.escritorio, path: '/dashboard/customers' })
    await page.getByRole('heading', { name: 'Clientes' }).waitFor()
    await shot(page, 'clientes-lista-escritorio')
    await page.getByRole('searchbox', { name: 'Buscar cliente' }).fill('961123')
    await page.getByRole('button', { name: /Guadalupe Ruiz/ }).click()
    await dialog(page).getByLabel(/^Nombre/).fill('Guadalupe Ruiz Mora')
    await dialog(page).getByRole('button', { name: 'Guardar datos' }).click()
    await until(() => q("select name from customers where phone='9611234567'") === 'Guadalupe Ruiz Mora', 'nombre guardado')

    await dialog(page).getByLabel(/^Teléfono/).fill('9619876543')
    await dialog(page).getByRole('button', { name: 'Guardar datos' }).click()
    await dialog(page).getByText(/Ese teléfono ya es de Guillermo Paz/).waitFor()
    await shot(page, 'clientes-telefono-repetido')
    assert.equal(q("select count(*) from customers where phone in ('9611234567','9619876543')"), '2')
    await dialog(page).getByLabel(/^Teléfono/).fill('9611234567')

    await dialog(page).getByRole('button', { name: /Av\. Central 120/ }).click()
    await dialog(page).getByLabel(/^Dirección/).fill('Av. Central 120, Col. Centro')
    await dialog(page).getByLabel(/^Referencias/).fill('Portón negro junto a la farmacia')
    await dialog(page).getByLabel(/^Ubicación en el mapa/).fill('esto no es un enlace')
    await dialog(page).getByRole('button', { name: 'Guardar dirección' }).click()
    await dialog(page).getByText(/No entendí la ubicación/).waitFor()
    await dialog(page).getByLabel(/^Ubicación en el mapa/).fill('https://www.google.com/maps/@16.753100,-93.116200,17z')
    const map = await dialog(page).getByRole('link', { name: 'Abrir mapa' }).getAttribute('href')
    assert.match(map, /maps\/@16\.753100/)
    await shot(page, 'clientes-direccion-escritorio')
    await dialog(page).getByRole('button', { name: 'Guardar dirección' }).click()
    await dialog(page).getByText('escrita por el negocio', { exact: false }).waitFor()
    await shot(page, 'clientes-ficha-escritorio')
    assert.equal(saved(), 'Guadalupe Ruiz Mora|Av. Central 120, Col. Centro|Portón negro junto a la farmacia|true')

    for (const size of ['tablet', 'telefono']) {
        await page.setViewportSize(SIZES[size])
        await shot(page, `clientes-ficha-${size}`)
        await dialog(page).getByRole('button', { name: /Av\. Central 120/ }).click()
        await shot(page, `clientes-direccion-${size}`)
        await dialog(page).getByRole('button', { name: 'Volver' }).click()
    }
    await dialog(page).getByRole('button', { name: 'Cerrar' }).last().click()
    await page.getByRole('searchbox', { name: 'Buscar cliente' }).fill('')
    await page.getByRole('button', { name: /Guillermo Paz 961/ }).waitFor()
    await shot(page, 'clientes-lista-telefono')

    await page.getByRole('button', { name: 'Nuevo cliente' }).click()
    await dialog(page).getByLabel(/^Teléfono/).fill('9610000001')
    await dialog(page).getByRole('button', { name: 'Crear cliente' }).click()
    await dialog(page).getByRole('button', { name: 'Agregar dirección' }).waitFor()
    await until(() => q("select count(*) from customers where phone='9610000001' and name is null") === '1', 'cliente solo con número')
    assert.deepEqual(page.errors, [])
    await ctx.close()
})

for (const size of ['escritorio', 'tablet', 'telefono']) {
    await step(`cajero (${size}): con el teléfono aparecen nombre, dirección y referencias; los cambia solo para ese pedido`, async () => {
        const { ctx, page } = await session(browser, { viewport: SIZES[size] })
        const ticket = page.locator('.pv-ticket')
        const name = page.getByLabel('Mesa o nombre')
        const phone = page.getByLabel('Teléfono del cliente para WhatsApp (opcional)')
        const address = page.getByLabel('Dirección de entrega', { exact: true }).last()
        const reference = page.getByLabel('Referencia para el repartidor')
        await page.getByRole('button', { name: /^Agregar Grande,/ }).click()
        const open = page.locator('.pv-bar button, .pv-bar a').first()
        if (size === 'telefono' && await open.isVisible()) await open.click()
        await ticket.getByRole('radio', { name: 'Domicilio' }).or(ticket.getByRole('button', { name: 'Domicilio' })).first().click()
        await phone.fill('9611234567')
        await until(() => true, 'ok')
        await page.waitForFunction(() => document.querySelector('input[aria-label="Dirección de entrega"]')?.value.startsWith('Av. Central 120, Col.'))
        assert.equal(await name.inputValue(), 'Guadalupe Ruiz Mora')
        assert.match(await reference.inputValue(), /^Portón negro junto a la farmacia · Ubicación del cliente: https:\/\/www\.google\.com\/maps/)
        await address.scrollIntoViewIfNeeded()
        await shot(page, `pos-autocompletado-${size}`)
        // Al corregir el número se quita lo que se llenó solo.
        await phone.fill('961123456')
        await page.waitForFunction(() => document.querySelector('input[aria-label="Dirección de entrega"]')?.value === '')
        assert.equal(await name.inputValue(), '')
        // Por nombre: se ofrece y al tocarlo se llena.
        await phone.fill('')
        await name.fill('Guada')
        await ticket.getByRole('option', { name: /Guadalupe Ruiz Mora/ }).click()
        assert.equal(await address.inputValue(), 'Av. Central 120, Col. Centro')
        if (size === 'escritorio') {
            await reference.fill('Hoy tocar el timbre')
            await ticket.getByRole('button', { name: /^(Preparar|Guardar)\s*paga al entregar/ }).click()
            await until(() => q("select count(*) from orders where delivery_reference='Hoy tocar el timbre' and delivery_address='Av. Central 120, Col. Centro'") === '1', 'pedido con la referencia de hoy')
            assert.equal(saved(), 'Guadalupe Ruiz Mora|Av. Central 120, Col. Centro|Portón negro junto a la farmacia|true', 'la guardada no cambia')
        } else {
            await ticket.getByRole('button', { name: 'Borrar', exact: true }).click()
        }
        assert.deepEqual(page.errors, [])
        await ctx.close()
    })
}

await step('el cajero no ve ni abre «Clientes»', async () => {
    const { ctx, page } = await session(browser, { viewport: SIZES.escritorio, path: '/dashboard/customers' })
    await page.getByText(/No tienes acceso a esta sección/).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Clientes' }).count(), 0)
    await ctx.close()
})

await browser.close()
if (problems.length) console.log(problems.join('\n'))
process.exit(failed || problems.length ? 1 : 0)
