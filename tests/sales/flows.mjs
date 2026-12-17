// Recorridos de venta como cajero con turno lleno, contra la app LOCAL (node tests/sales/local.mjs).
// Uso: NODE_PATH=<carpeta con playwright-core> node tests/sales/flows.mjs [filtro]
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { psql } from '../../docker/local/env.mjs'

const require = createRequire(import.meta.url)
const { BASE, sleep, launch, session } = require('./lib.cjs')

const q = (sql) => psql(sql).trim()
const num = (sql) => Number(q(sql))
const A = () => q("select id from businesses where name='La Brasa'")
const orderByName = (name) => q(`select id from orders where table_number='${name}' order by created_at desc limit 1`)
const paid = (id) => num(`select coalesce(sum(amount),0) from payments where order_id='${id}' and status='paid'`)
const total = (id) => num(`select total_snapshot from orders where id='${id}'`)
const items = (id) => q(`select string_agg(quantity||'x '||name_snapshot, ', ' order by name_snapshot) from order_items where order_id='${id}'`)
/** Espera a que la base llegue a lo esperado (la cola sube por detrás). */
async function until(fn, what, ms = 12000) {
    const end = Date.now() + ms
    let last
    while (Date.now() < end) {
        try { last = fn(); if (last === true) return } catch (e) { last = e.message }
        await sleep(300)
    }
    throw new Error(`No se cumplió: ${what} (${last})`)
}

/** En pantallas anchas pedidos y carta están a la vista; solo el teléfono tiene selector. Caja es otra pantalla. */
async function tab(page, name) {
    const sell = page.url().includes('/dashboard/pos')
    if (name === 'Caja') return page.locator('.pv-top').getByRole('link', { name: 'Caja' }).click()
    if (name === 'Vender' && !sell) return page.locator('.pv-return a').click()
    const b = page.locator('.pv-switch').getByRole('button', { name: new RegExp(`^${name}`) })
    if (await b.isVisible()) await b.click()
}
/** Tocar un producto agrega uno «con todo», sin ventanas. */
async function product(page, name) {
    await page.getByRole('button', { name: new RegExp(`^Agregar ${name},`) }).click()
    await sleep(300) // dos toques seguidos al mismo producto se toman como rebote
}
const units = (page) => page.locator('.pv-menu .pv-units')
const ticket = (page) => page.locator('.pv-ticket')
const card = (page, name) => page.locator('.pv-order', { has: page.locator('.pv-order__text b', { hasText: new RegExp(`^${name}$`) }) })
const dialog = (page) => page.getByRole('dialog').last()
const nameInput = (page) => page.getByLabel('Mesa o nombre')
const phoneInput = (page) => page.getByLabel('Teléfono del cliente para WhatsApp (opcional)')
const payNow = (page) => ticket(page).getByRole('button', { name: /^Cobrar ahora/ })
const saveLater = (page) => ticket(page).getByRole('button', { name: /^Guardar\s*paga al entregar/ })

/** Cobra lo que esté en la hoja de cobro. */
async function charge(page, method) {
    const d = dialog(page)
    await d.locator('.pay-confirm, input').first().waitFor()
    if (await d.getByText('Abre tu turno para cobrar').count()) {
        await d.getByRole('button', { name: '$500' }).click()
        await d.getByRole('button', { name: 'Abrir turno y seguir' }).click()
    }
    if (method) await d.getByText(method, { exact: true }).click()
    await d.locator('.pay-confirm:not([disabled])').click()
}
async function closeDone(page) {
    const b = page.getByRole('dialog').getByRole('button', { name: /^Listo/ })
    await b.first().click({ timeout: 8000 })
}
async function sell(page, name, products, { method } = {}) {
    await tab(page, 'Vender')
    for (const p of products) await product(page, p)
    await nameInput(page).fill(name)
    await payNow(page).click()
    await charge(page, method)
    await closeDone(page)
    await until(() => orderByName(name) !== '' && paid(orderByName(name)) > 0, `venta ${name}`)
    return orderByName(name)
}
async function modify(page, name) {
    await tab(page, 'Pedidos')
    await card(page, name).locator('.pv-order__info').click()
    await ticket(page).getByRole('heading', { name: new RegExp(`Pedido .*${name}`) }).waitFor()
}
const line = (page, p) => ticket(page).getByRole('button', { name: `Cambiar ${p}`, exact: true })
const removeLine = async (page, p) => {
    await line(page, p).click()
    await ticket(page).getByRole('button', { name: 'Quitar del pedido' }).click()
}

const cases = []
const it = (name, fn, opts) => cases.push({ name, fn, opts })

it('el pedido a medio capturar sobrevive ir a Caja, modificar otro pedido y recargar', async (page) => {
    await product(page, 'Clásica'); await product(page, 'Nachos')
    await nameInput(page).fill('Borrador')
    await tab(page, 'Caja'); await page.waitForURL(/\/dashboard\/cash/)
    await tab(page, 'Vender'); await page.waitForURL(/\/dashboard\/pos/)
    await ticket(page).getByText('Nachos').first().waitFor()
    assert.equal(await nameInput(page).inputValue(), 'Borrador')
    await modify(page, 'Luis')
    await ticket(page).getByRole('button', { name: 'Salir sin guardar' }).click()
    assert.equal(await nameInput(page).inputValue(), 'Borrador', 'vuelve después de modificar otro')
    await page.reload({ waitUntil: 'networkidle' })
    await ticket(page).getByText('Nachos').first().waitFor()
    assert.equal(await nameInput(page).inputValue(), 'Borrador', 'sobrevive recargar')
    await page.context().setOffline(true)
    await product(page, 'Limonada mineral')
    await tab(page, 'Pedidos'); await tab(page, 'Vender')
    await ticket(page).getByText('Limonada mineral').waitFor()
    await page.context().setOffline(false)
    await ticket(page).getByRole('button', { name: 'Borrar', exact: true }).click()
})

it('cliente: se registra solo y después se encuentra por teléfono y por las primeras letras', async (page) => {
    await product(page, 'Clásica')
    await nameInput(page).fill('Rigoberta Paz')
    await phoneInput(page).fill('5512340001')
    await payNow(page).click()
    await charge(page); await closeDone(page)
    await until(() => num(`select count(*) from customers where phone='5512340001' and name='Rigoberta Paz'`) === 1, 'alta automática')
    await product(page, 'Clásica')
    await nameInput(page).fill('Rigo')
    await ticket(page).getByRole('option', { name: /Rigoberta Paz/ }).click()
    assert.match(await phoneInput(page).inputValue(), /551.?234.?0001/)
    await nameInput(page).fill('')
    await phoneInput(page).fill('5512340')
    await ticket(page).getByRole('option', { name: /Rigoberta Paz/ }).waitFor()
    // Las sugerencias no tapan los renglones.
    const line = await ticket(page).locator('.pv-line').first().boundingBox()
    const list = await ticket(page).locator('.pos-cust-suggest').boundingBox()
    assert.ok(list.y >= line.y + line.height - 1, 'las sugerencias quedan debajo')
    await ticket(page).getByRole('button', { name: 'Borrar', exact: true }).click()
    assert.equal(num(`select count(*) from customers where phone='5512340001'`), 1, 'sin duplicados')
})

it('ya pagó una hamburguesa y quiere otra cosa más cara: cobra solo la diferencia', async (page) => {
    const id = await sell(page, 'Cambio Caro', ['Clásica'])
    await modify(page, 'Cambio Caro')
    await removeLine(page, 'Clásica')
    await product(page, 'BBQ con tocino')
    await ticket(page).getByText('Falta cobrar $40.00').waitFor()
    await ticket(page).getByRole('button', { name: /^Cobrar \$40\.00/ }).click()
    await dialog(page).getByRole('button', { name: 'Guardar cambio' }).click()
    await dialog(page).getByRole('button', { name: 'Cobrar $40.00' }).waitFor()
    await charge(page); await closeDone(page)
    await until(() => paid(id) === 135 && total(id) === 135, 'cobrada la diferencia')
    assert.equal(items(id), '1x BBQ con tocino')
    await tab(page, 'Pedidos')
    await card(page, 'Cambio Caro').getByText('Ya no: 1 × Clásica').waitFor()
})

it('quiere algo más barato: sin permiso lo dice claro y no cambia nada', async (page) => {
    const id = await sell(page, 'Sin Permiso', ['BBQ con tocino'])
    await modify(page, 'Sin Permiso')
    await removeLine(page, 'BBQ con tocino')
    await product(page, 'Clásica')
    await ticket(page).getByText(/no tienes permiso/).waitFor()
    assert.ok(await ticket(page).getByRole('button', { name: /Guardar y devolver \$40\.00/ }).isDisabled())
    await ticket(page).getByRole('button', { name: 'Salir sin guardar' }).click()
    assert.equal(items(id), '1x BBQ con tocino')
})

it('con permiso: «Devuelve $X», elige cómo lo devuelve y la caja cuadra', async (page) => {
    const id = await sell(page, 'Devolver', ['BBQ con tocino', 'Refresco 600 ml'], { method: 'Tarjeta' })
    await modify(page, 'Devolver')
    await removeLine(page, 'BBQ con tocino')
    await product(page, 'Clásica')
    await ticket(page).getByText('Devuelve $40.00').first().waitFor()
    await ticket(page).getByRole('button', { name: 'Guardar y devolver $40.00' }).dblclick()
    await dialog(page).getByText('Efectivo', { exact: true }).click()
    await page.screenshot({ path: `${process.env.SHOTS || '.'}/confirmar-devolucion.png` })
    await dialog(page).getByRole('button', { name: 'Devolver $40.00 y guardar' }).dblclick()
    await dialog(page).getByRole('button', { name: 'Ya lo devolví' }).click()
    await until(() => paid(id) === 123 && total(id) === 123, 'devolución registrada')
    assert.equal(q(`select method||' '||amount from payments where order_id='${id}' and amount<0`), 'cash -40.00')
    assert.equal(num(`select count(*) from order_edits where order_id='${id}'`), 1, 'sin duplicados')
}, { who: 'owner' })

it('cambiar notas y cantidad de lo ya pedido conserva el precio aunque suba la carta', async (page) => {
    const id = await sell(page, 'Precio', ['Nachos'])
    psql(`update products set price=99, price_changed_at=now()-interval '10 days' where business_id='${A()}' and name='Nachos'`)
    try {
        await page.reload({ waitUntil: 'networkidle' })
        await modify(page, 'Precio')
        await line(page, 'Nachos').click()
        await ticket(page).getByLabel('Notas para cocina').pressSequentially('sin jalapeño')
        await ticket(page).getByRole('button', { name: 'Listo', exact: true }).click()
        await ticket(page).getByRole('button', { name: 'Guardar cambios' }).click()
        await until(() => q(`select notes from order_items where order_id='${id}'`) === 'sin jalapeño', 'nota guardada')
        assert.equal(total(id), 80)
    } finally {
        psql(`update products set price=80, price_changed_at=null where business_id='${A()}' and name='Nachos'`)
    }
})

it('pago dividido: una parte en efectivo y lo demás con tarjeta', async (page) => {
    await product(page, 'Doble queso')
    await nameInput(page).fill('Dividido')
    await payNow(page).click()
    await dialog(page).getByText('Cobrar solo una parte').click()
    await dialog(page).getByLabel('Cuánto se cobra ahora').fill('50')
    await charge(page); await closeDone(page)
    await tab(page, 'Pedidos')
    await card(page, 'Dividido').getByRole('button', { name: 'Más' }).click()
    await dialog(page).getByRole('button', { name: 'Cobrar ahora $75.00' }).click()
    await dialog(page).getByText('Tarjeta', { exact: true }).click()
    await charge(page); await closeDone(page)
    const id = orderByName('Dividido')
    await until(() => paid(id) === 125, 'pagado completo')
    assert.equal(q(`select string_agg(method||' '||amount::int, ', ' order by amount) from payments where order_id='${id}'`), 'cash 50, card 75')
})

it('sin turno: ofrece abrirlo y regresa al mismo cobro', async (page) => {
    await product(page, 'Clásica')
    await nameInput(page).fill('Sin Turno')
    await payNow(page).click()
    await dialog(page).getByText('Abre tu turno para cobrar').waitFor()
    await dialog(page).getByRole('button', { name: '$500' }).click()
    await dialog(page).getByRole('button', { name: 'Abrir turno y seguir' }).click()
    await dialog(page).getByRole('button', { name: 'Cobrar $95.00' }).waitFor()
    await charge(page); await closeDone(page)
    await until(() => paid(orderByName('Sin Turno')) === 95, 'cobrado')
}, { who: 'cajero2' })

it('listo, regresar un paso, y lo nuevo en un pedido listo vuelve a Preparando', async (page) => {
    const id = await sell(page, 'Listo', ['Clásica'])
    const status = () => q(`select status from orders where id='${id}'`)
    const ready = () => card(page, 'Listo').getByRole('button', { name: 'Listo', exact: true }).click()
    await ready()
    await until(() => status() === 'READY', 'listo')
    await page.locator('.pv-said', { hasText: 'listo' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Deshacer' }).count(), 0, 'sin avisos con Deshacer')
    await card(page, 'Listo').getByRole('button', { name: 'Más' }).click()
    await dialog(page).getByRole('button', { name: 'Regresar a Preparando' }).click()
    await until(() => status() === 'OPEN', 'regresado')
    await ready()
    await until(() => status() === 'READY', 'listo otra vez')
    await modify(page, 'Listo')
    await product(page, 'Nachos')
    await saveLater(page).click()
    await until(() => status() === 'OPEN', 'vuelve a preparar')
    await card(page, 'Listo').locator('.pv-order__text > span', { hasText: 'Nachos' }).getByText('Nuevo').waitFor()
})

it('entregado por error: «Ver entregados» → «Regresar», sin tocar el dinero', async (page) => {
    const id = await sell(page, 'Regresado', ['Clásica'])
    const status = () => q(`select status from orders where id='${id}'`)
    await card(page, 'Regresado').getByRole('button', { name: 'Listo', exact: true }).click()
    await card(page, 'Regresado').getByRole('button', { name: 'Entregar', exact: true }).click()
    await until(() => status() === 'CLOSED', 'entregado')
    await page.getByRole('button', { name: 'Ver entregados' }).click()
    await page.locator('.pv-done', { hasText: 'Regresado' }).getByRole('button', { name: 'Regresar' }).click()
    await until(() => status() === 'READY', 'regresó a Listos')
    assert.equal(paid(id), 95)
    await card(page, 'Regresado').getByRole('button', { name: 'Entregar', exact: true }).waitFor()
})

it('varias iguales: cambiar solo una (quitar un ingrediente) sin tocar las otras', async (page) => {
    psql(`insert into wa_settings(business_id, enabled, bot_ingredients, bot_ingredient_category_ids)
          select '${A()}', false, 'Cebolla, Tomate', array[category_id] from products where business_id='${A()}' and name='Clásica' and deleted_at is null
          on conflict (business_id) do update set bot_ingredients=excluded.bot_ingredients, bot_ingredient_category_ids=excluded.bot_ingredient_category_ids`)
    await page.reload({ waitUntil: 'networkidle' })
    await product(page, 'Clásica'); await product(page, 'Clásica'); await product(page, 'Clásica')
    assert.equal(await page.getByRole('dialog').count(), 0, 'agregar no abre ventanas')
    await units(page).getByRole('button', { name: 'Cambiar una' }).click()
    await units(page).getByRole('button', { name: 'Cebolla', exact: true }).click()
    await units(page).getByRole('button', { name: 'Listo' }).click()
    await units(page).locator('.pv-unit', { hasText: 'sin cebolla' }).waitFor()
    await units(page).locator('.pv-unit', { hasText: 'con todo' }).getByText('2', { exact: true }).waitFor()
    await nameInput(page).fill('La Dos')
    await payNow(page).click()
    await charge(page); await closeDone(page)
    await until(() => orderByName('La Dos') !== '' && paid(orderByName('La Dos')) === 285, 'venta')
    assert.equal(q(`select string_agg(quantity||':'||coalesce(notes,'-'), ', ' order by quantity desc) from order_items where order_id='${orderByName('La Dos')}'`), '2:-, 1:Sin cebolla')
})

it('cambiar y deshacer deja un solo renglón; «−» quita primero la que no tiene cambios; la nota no pierde el foco', async (page) => {
    await product(page, 'Clásica'); await product(page, 'Clásica')
    await units(page).getByRole('button', { name: 'Cambiar una' }).click()
    assert.equal(await ticket(page).locator('.pv-line').count(), 1, 'abrir no parte el renglón')
    const note = units(page).getByLabel('Notas para cocina')
    await note.pressSequentially('bien cocida', { delay: 20 })
    assert.equal(await note.inputValue(), 'bien cocida')
    assert.equal(await ticket(page).locator('.pv-line').count(), 2)
    await note.fill('')
    assert.equal(await ticket(page).locator('.pv-line').count(), 1, 'vuelve a juntarse')
    await note.fill('para llevar aparte')
    await units(page).getByRole('button', { name: 'Listo' }).click()
    await page.getByRole('button', { name: 'Quitar una Clásica' }).click()
    assert.equal(await ticket(page).locator('.pv-line').count(), 1)
    await ticket(page).locator('.pv-line', { hasText: 'para llevar aparte' }).waitFor()
    await page.getByRole('button', { name: 'Quitar una Clásica' }).click()
    assert.equal(await ticket(page).locator('.pv-line').count(), 0)
})

it('pedido pagado de dos: cambiar una desde la cuenta cobra la diferencia y se puede volver a poner', async (page) => {
    psql(`insert into product_extras(business_id,category_id,name,price) select '${A()}', category_id, 'Queso de prueba', 15 from products where business_id='${A()}' and name='Clásica' and deleted_at is null`)
    try {
        await page.reload({ waitUntil: 'networkidle' })
        const id = await sell(page, 'Una De Dos', ['Clásica', 'Clásica'])
        await modify(page, 'Una De Dos')
        await line(page, 'Clásica').click()
        await ticket(page).getByRole('button', { name: /^Queso de prueba/ }).click()
        await ticket(page).getByRole('button', { name: 'Listo', exact: true }).click()
        await ticket(page).getByText('Falta cobrar $15.00').waitFor()
        await ticket(page).getByRole('button', { name: 'Volver a poner' }).click()
        assert.equal(await ticket(page).locator('.pv-line__qty').allTextContents().then((t) => t.reduce((a, b) => a + Number(b), 0)), 3, 'lo guardado vuelve completo y lo cambiado queda como nuevo')
        await ticket(page).getByRole('button', { name: 'Salir sin guardar' }).click()
        await modify(page, 'Una De Dos')
        await line(page, 'Clásica').click()
        await ticket(page).getByRole('button', { name: /^Queso de prueba/ }).click()
        await ticket(page).getByRole('button', { name: /^Cobrar \$15\.00/ }).click()
        await dialog(page).getByRole('button', { name: 'Guardar cambio' }).click()
        await charge(page); await closeDone(page)
        await until(() => paid(id) === 205 && total(id) === 205, 'cobrada la diferencia')
        assert.equal(q(`select string_agg(quantity||':'||coalesce(notes,'-'), ', ' order by coalesce(notes,'')) from order_items where order_id='${id}'`), '1:-, 1:+ Queso de prueba')
    } finally { psql(`delete from product_extras where business_id='${A()}' and name='Queso de prueba'`) }
})

it('dos equipos: el segundo recibe aviso y no pisa', async (page, browser) => {
    const id = await sell(page, 'Dos Equipos', ['Clásica', 'Nachos'])
    const other = await session(browser, { who: 'owner' })
    try {
        await modify(page, 'Dos Equipos')
        await removeLine(page, 'Nachos')
        await modify(other.page, 'Dos Equipos')
        await product(other.page, 'Limonada mineral')
        await saveLater(other.page).click()
        await until(() => /Limonada/.test(items(id)), 'primer cambio')
        await ticket(page).getByText('Otro equipo cambió este pedido.').waitFor({ timeout: 25000 })
        assert.ok(await ticket(page).getByRole('button', { name: /Guardar/ }).first().isDisabled())
        await ticket(page).getByRole('button', { name: 'Volver a cargarlo' }).click()
        await ticket(page).getByText('Limonada mineral').waitFor()
    } finally { await other.ctx.close() }
})

it('sin internet: cambiar un pedido se guarda aquí y sube al volver', async (page) => {
    const id = await sell(page, 'Sin Red', ['Clásica'])
    await tab(page, 'Pedidos')
    await card(page, 'Sin Red').waitFor()
    await page.context().setOffline(true)
    await modify(page, 'Sin Red')
    await product(page, 'Nachos')
    await saveLater(page).click()
    await card(page, 'Sin Red').getByText('Por subir').waitFor()
    await card(page, 'Sin Red').getByText('Debe $80.00').waitFor()
    await page.context().setOffline(false)
    await until(() => total(id) === 175, 'subido', 30000)
})

it('cancelar un pedido pagado: el cajero no puede; el dueño elige devolver o conservar', async (page, browser) => {
    const keep = await sell(page, 'No Recoge', ['Clásica'])
    await tab(page, 'Pedidos')
    await card(page, 'No Recoge').getByRole('button', { name: 'Más' }).click()
    await dialog(page).getByText('Para cancelar pide a un administrador.').waitFor()
    const o = await session(browser, { who: 'owner' })
    try {
        await tab(o.page, 'Pedidos')
        await card(o.page, 'No Recoge').getByRole('button', { name: 'Más' }).click()
        await dialog(o.page).getByRole('button', { name: 'Cancelar pedido' }).click()
        await dialog(o.page).getByRole('button', { name: 'No recogió' }).click()
        await dialog(o.page).getByText('No se devuelve', { exact: true }).click()
        await o.page.screenshot({ path: `${process.env.SHOTS || '.'}/cancelar.png` })
        await dialog(o.page).getByRole('button', { name: 'Sí, cancelar pedido' }).click()
        await until(() => q(`select status from orders where id='${keep}'`) === 'CANCELLED', 'cancelado')
        assert.equal(paid(keep), 95, 'el dinero se conserva')
    } finally { await o.ctx.close() }
})

it('un pedido de WhatsApp que entra a media venta avisa sin tapar ni borrar', async (page) => {
    await product(page, 'Clásica')
    await nameInput(page).fill('A media venta')
    psql(`insert into wa_orders(business_id,phone,customer_name,service_type,items,total) values ('${A()}','5215512349999','Wapp','pickup','[{"name":"Clásica","price":95,"quantity":1}]',95)`)
    try {
        await page.locator('.wa-inbox').waitFor({ timeout: 40000 })
        const strip = await page.locator('.wa-inbox').boundingBox()
        const head = await ticket(page).boundingBox()
        assert.ok(strip.y + strip.height <= head.y + 1, 'la franja no tapa el pedido')
        assert.equal(await nameInput(page).inputValue(), 'A media venta')
        await ticket(page).getByRole('button', { name: 'Borrar', exact: true }).click()
    } finally { psql(`delete from wa_orders where customer_name='Wapp'`) }
})

it('cierre de turno: muestra pendientes con enlace y regresa al arqueo', async (page) => {
    await tab(page, 'Caja')
    await page.getByRole('button', { name: 'Arqueo y cerrar turno' }).click()
    await page.locator('.shift-pending a').first().click()
    await page.getByRole('link', { name: '‹ Volver al arqueo' }).click()
    await page.locator('.shift-pending').waitFor()
})

it('desde el historial se modifica un entregado del turno', async (page) => {
    const id = await sell(page, 'Entregado', ['Clásica'])
    await tab(page, 'Pedidos')
    await card(page, 'Entregado').getByRole('button', { name: 'Listo', exact: true }).click()
    await card(page, 'Entregado').getByRole('button', { name: 'Entregar', exact: true }).click()
    await until(() => q(`select status from orders where id='${id}'`) === 'CLOSED', 'entregado')
    await page.goto(`${BASE}/dashboard/orders?open=${id}`, { waitUntil: 'networkidle' })
    await page.getByRole('link', { name: 'Modificar pedido' }).click()
    await ticket(page).getByRole('heading', { name: /Pedido .*Entregado/ }).waitFor()
    await product(page, 'Nachos')
    await ticket(page).getByRole('button', { name: /^Cobrar \$80\.00/ }).click()
    await dialog(page).getByRole('button', { name: 'Cobrar $80.00' }).waitFor()
    await charge(page); await closeDone(page)
    await until(() => paid(id) === 175 && total(id) === 175, 'cobrado')
})

it('teléfono mal escrito: avisa y no pierde el pedido; teléfono repetido no duplica al cliente', async (page) => {
    await product(page, 'Clásica')
    await nameInput(page).fill('Mal Numero')
    await phoneInput(page).fill('55123')
    await payNow(page).click()
    await charge(page)
    await page.getByText('El teléfono debe tener 10 dígitos').first().waitFor()
    assert.equal(orderByName('Mal Numero'), '', 'no se guardó con un número malo')
    await page.keyboard.press('Escape')
    assert.equal(await nameInput(page).inputValue(), 'Mal Numero')
    await phoneInput(page).fill('5512340001')
    await nameInput(page).fill('Otra Persona')
    await payNow(page).click()
    await charge(page); await closeDone(page)
    await until(() => orderByName('Otra Persona') !== '', 'venta')
    assert.equal(num(`select count(*) from customers where phone='5512340001'`), 1)
})

it('producto agotado (desactivado) sale de la carta y del pedido a medias, con aviso', async (page) => {
    await product(page, 'Nachos'); await product(page, 'Clásica')
    psql(`update products set active=false where business_id='${A()}' and name='Nachos'`)
    try {
        await page.reload({ waitUntil: 'networkidle' })
        await page.getByText(/ya no está|ya no se vende|no disponible/i).first().waitFor()
        assert.equal(await page.getByRole('button', { name: /^Agregar Nachos,/ }).count(), 0)
        await ticket(page).getByText('Clásica').first().waitFor()
        await ticket(page).getByRole('button', { name: 'Borrar', exact: true }).click()
    } finally { psql(`update products set active=true where business_id='${A()}' and name='Nachos'`) }
})

it('si la impresora falla, la venta queda registrada', async (page) => {
    await page.evaluate(() => { window.print = () => { throw new Error('sin impresora') } })
    await product(page, 'Clásica')
    await nameInput(page).fill('Sin Impresora')
    await payNow(page).click()
    await charge(page)
    await until(() => orderByName('Sin Impresora') !== '' && paid(orderByName('Sin Impresora')) === 95, 'venta guardada')
    page.errors.length = 0 // el error lo provoca esta prueba
})

it('la comanda de cocina muestra lo que se agregó y lo que ya no', async (page, browser) => {
    await sell(page, 'Comanda', ['Clásica', 'Nachos'])
    const k = await session(browser, { who: 'cocina', path: '/dashboard/kitchen' })
    try {
        const ticketK = k.page.locator('.kds-ticket', { hasText: 'Comanda' })
        await ticketK.waitFor()
        await modify(page, 'Comanda')
        await removeLine(page, 'Nachos')
        await product(page, 'Hawaiana')
        await saveLater(page).click()
        await dialog(page).getByRole('button', { name: 'Guardar cambio' }).click()
        await ticketK.getByText('Ya no:').waitFor({ timeout: 30000 })
        await ticketK.locator('li', { hasText: 'Hawaiana' }).getByText('Nuevo').waitFor()
        await k.page.screenshot({ path: `${process.env.SHOTS || '.'}/cocina.png` })
    } finally { await k.ctx.close() }
})

it('a domicilio con extra, nota por unidad y descuento; reimprime el ticket completo', async (page) => {
    psql(`insert into product_extras(business_id,category_id,name,price) select '${A()}', category_id, 'Tocino extra', 20 from products where business_id='${A()}' and name='Clásica' and deleted_at is null`)
    try {
        await page.reload({ waitUntil: 'networkidle' })
        await page.getByRole('button', { name: 'Dictar' }).waitFor()
        await product(page, 'Clásica')
        await units(page).getByRole('button', { name: 'Cambiar' }).click()
        await units(page).getByRole('button', { name: /^Tocino extra/ }).click()
        await units(page).getByLabel('Notas para cocina').fill('bien cocida')
        await units(page).getByRole('button', { name: 'Listo' }).click()
        await ticket(page).getByText('Domicilio', { exact: true }).click()
        await nameInput(page).fill('Casa Azul')
        assert.ok(await payNow(page).isDisabled(), 'sin dirección no continúa')
        await ticket(page).getByLabel('Dirección de entrega').fill('Calle Uno 10')
        await ticket(page).getByLabel('Referencia para el repartidor').fill('portón negro')
        await payNow(page).click()
        await dialog(page).getByRole('button', { name: 'Agregar descuento' }).click()
        await dialog(page).getByLabel('Descuento', { exact: true }).fill('10')
        await dialog(page).getByLabel('Motivo del descuento').fill('cliente frecuente')
        await charge(page); await closeDone(page)
        await until(() => orderByName('Casa Azul') !== '' && paid(orderByName('Casa Azul')) > 0, 'venta')
        const id = orderByName('Casa Azul')
        assert.equal(q(`select service_type||'|'||delivery_address||'|'||delivery_reference||'|'||discount_amount from orders where id='${id}'`), 'delivery|Calle Uno 10|portón negro|11.50')
        assert.equal(q(`select notes from order_items where order_id='${id}'`), '+ Tocino extra · bien cocida')
        assert.equal(total(id), 103.5)
        await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++ } })
        await tab(page, 'Pedidos')
        await card(page, 'Casa Azul').getByRole('button', { name: 'Más' }).click()
        await dialog(page).getByRole('button', { name: 'Reimprimir ticket' }).click()
        await page.getByRole('button', { name: 'Imprimir', exact: true }).click()
        await page.waitForFunction(() => window.__prints === 1)
    } finally { psql(`delete from product_extras where business_id='${A()}' and name='Tocino extra'`) }
})

const only = process.argv[2]
const browser = await launch()
let failed = 0
for (const c of cases) {
    if (only && !c.name.includes(only)) continue
    const s = await session(browser, c.opts)
    try {
        await c.fn(s.page, browser)
        assert.deepEqual(s.page.errors, [], 'errores de la página')
        console.log('✔', c.name)
    } catch (e) {
        failed++
        console.log('✖', c.name, '\n   ', e.message.split('\n').slice(0, 6).join('\n    '))
        await s.page.screenshot({ path: `${process.env.SHOTS || '.'}/fallo-${failed}.png` })
    } finally { await s.ctx.close() }
}
await browser.close()
console.log(failed ? `${failed} fallaron` : 'todos pasaron')
process.exit(failed ? 1 : 0)
