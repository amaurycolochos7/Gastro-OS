// Recorridos del modo «Food truck · Una persona» (solo local). Requiere: base recién sembrada,
// la app en APP_URL (por omisión http://127.0.0.1:3200) y playwright-core en NODE_PATH.
//   node tests/truck/flows.mjs [filtro]
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { psql } from '../../docker/local/env.mjs'

const require = createRequire(import.meta.url)
const T = require('./lib.cjs')
const only = process.argv[2]
const one = (sql) => psql(sql).trim()
const num = (sql) => Number(one(sql))
const scenario = (...args) => execFileSync(process.execPath, ['tests/truck/scenario.mjs', ...args], { stdio: 'ignore' })
const reset = (...args) => {
    psql(`delete from payments; delete from order_items; delete from orders; delete from cash_movements; delete from cash_registers;`)
    scenario(...args)
}
const A = () => one("select id from businesses where name='La Brasa'")

async function until(fn, expected, label, ms = 12000) {
    const end = Date.now() + ms
    let got
    do {
        got = await fn()
        if (String(got) === String(expected)) return
        await T.sleep(150)
    } while (Date.now() < end)
    assert.fail(`${label}: se esperaba «${expected}» y quedó «${got}»`)
}
const sqlUntil = (sql, expected, label) => until(() => one(sql), expected, label || sql)

// ── Acciones ──
const row = (page, who) => page.locator('.tk-row', { hasText: who })
const openRow = (page, who) => row(page, who).locator('.tk-row__main').click()
const main = (page) => page.locator('.tk-detail__foot .tk-main')
const newOrder = async (page) => { await page.locator('.tk-list__foot button').click(); await page.locator('.tk-product').first().waitFor() }
const add = async (page, name, times = 1) => {
    for (let i = 0; i < times; i++) { await page.locator('.tk-product', { hasText: name }).click(); await T.sleep(160) }
}
const setName = (page, name) => page.getByPlaceholder('Nombre (opcional)').fill(name)
const cobrar = (page) => page.locator('.tk-ticket__foot .tk-main').click()
const method = (page, label) => page.getByRole('radio', { name: label, exact: true }).click()
const confirmBtn = (page) => page.locator('.tk-pay__foot .tk-main')
const press = async (page, keys) => { for (const k of keys) await page.locator('.tk-keys button', { hasText: k }).click() }
const screen = async (page) => (await page.locator('.tk-screen > div').innerText()).replace(/\s+/g, ' ')
const confirm = async (page) => { await T.sleep(500); await confirmBtn(page).click() }
const backToQueue = (page) => page.locator('.tk-bar__back').click()

const order = (name, cols) => `select ${cols} from orders where customer_name='${name}' or table_number='${name}'`
const paysOf = (name) => `select coalesce(string_agg(method||' '||amount::float||' '||coalesce(cash_received::float::text,'-'), ', ' order by paid_at),'') from payments where status='paid' and order_id in (${order(name, 'id')})`
const sodaStock = () => num("select stock_current from inventory_items where name='Refresco 600 ml (botella)' and deleted_at is null")

// ── Casos ──
const cases = []
const test = (name, fn) => cases.push({ name, fn })

test('Activar y salir del modo no cambia ventas, turnos ni permisos', async (browser) => {
    reset()
    const state = () => one("select (select count(*) from orders)||'/'||(select count(*) from payments)||'/'||(select count(*) from cash_registers)||'/'||(select permission_overrides::text||kitchen_enabled::text from businesses where name='La Brasa')")
    const before = state()
    const { page, ctx } = await T.session(browser)
    await row(page, 'Luna').waitFor()
    await page.goto(T.BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
    await until(() => new URL(page.url()).pathname, '/dashboard/truck', 'con el modo activo, el POS lleva a Mi fila')
    await page.getByRole('button', { name: 'Más', exact: true }).click()
    await page.getByRole('button', { name: 'Salir del modo Food truck' }).click()
    await page.goto(T.BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
    assert.equal(new URL(page.url()).pathname, '/dashboard/pos')
    await page.locator('.pos-wrap').waitFor()
    assert.equal(state(), before)
    await ctx.close()
})

test('Sofía paga $226 en efectivo: faltante, cambio, exacto y sin duplicados', async (browser) => {
    reset()
    const stock = sodaStock()
    const orders = num('select count(*) from orders')
    const { page, ctx } = await T.session(browser)
    await newOrder(page)
    await add(page, 'Doble queso')
    await page.locator('.tk-items--edit button', { hasText: 'Doble queso' }).click()
    await page.getByRole('checkbox', { name: /Sin cebolla/ }).check()
    await page.getByRole('button', { name: 'Listo', exact: true }).click()
    await add(page, 'Papas a la francesa')
    await add(page, 'Refresco 600 ml', 2)
    await setName(page, 'Sofía')
    assert.match(await page.locator('.tk-ticket__foot .tk-sum').innerText(), /\$226\.00/)
    await cobrar(page)
    assert.match(await screen(page), /\$0\.00/, 'arranca en Exacto')
    assert.equal(await page.getByLabel('Efectivo recibido').inputValue(), '226.00')
    await press(page, ['2', '0', '0'])
    assert.match(await screen(page), /Faltan \$26\.00/)
    assert.equal(await confirmBtn(page).isDisabled(), true)
    await page.locator('.tk-quick button', { hasText: 'Exacto' }).click()
    await press(page, ['3', '0', '1', '.', '5', '0'])
    assert.match(await screen(page), /Cambio \$75\.50/)
    for (let i = 0; i < 6; i++) await press(page, ['Borrar'])
    assert.equal(await confirmBtn(page).isDisabled(), true, 'sin importe no se cobra')
    await press(page, ['3', '0', '0'])
    assert.match(await screen(page), /Cambio \$74\.00/)
    await T.sleep(500)
    await confirmBtn(page).dblclick()
    await page.locator('.tk-change').waitFor()
    assert.match(await page.locator('.tk-change').innerText(), /\$74\.00/)
    await page.getByRole('button', { name: 'Cambio entregado' }).click()
    await row(page, 'Sofía').waitFor()
    await sqlUntil(order('Sofía', "status||' '||total_snapshot::float||' '||call_number||' '||tracks_prep"), 'OPEN 226 45 true', 'pagar no marca listo')
    assert.equal(one(paysOf('Sofía')), 'cash 226 300')
    assert.equal(num('select count(*) from orders'), orders + 1)
    await until(() => stock - sodaStock(), 2, 'inventario descontado una vez')
    await ctx.close()
})

test('Tarjeta rechazada se deja por cobrar y luego se aprueba; transferencia pendiente se confirma después', async (browser) => {
    reset()
    const { page, ctx } = await T.session(browser)
    for (const [name, label, button, stored] of [['Tere', 'Tarjeta', /Terminal aprobada/, 'card 95 -'], ['Raúl', 'Transferencia', /Ya recibí/, 'transfer 95 -']]) {
        await newOrder(page)
        await add(page, 'Clásica')
        await setName(page, name)
        await cobrar(page)
        await method(page, label)
        await page.getByRole('button', { name: 'Dejar por cobrar' }).click()
        await row(page, name).waitFor()
        await sqlUntil(order(name, "status"), 'OPEN')
        assert.equal(one(paysOf(name)), '', `${label}: sin pago mientras no se confirme`)
        await openRow(page, name)
        await page.getByRole('button', { name: 'Cobrar ahora' }).click()
        await method(page, label)
        assert.match(await confirmBtn(page).innerText(), button)
        if (label === 'Transferencia') await page.getByLabel('Referencia (opcional)').fill('SPEI 4471')
        await confirm(page)
        await until(() => one(paysOf(name)), stored, 'pago guardado')
        await sqlUntil(order(name, "status"), 'OPEN', 'cobrar no cambia la etapa')
    }
    assert.equal(one(`select reference from payments where method='transfer' and order_id in (${order('Raúl', 'id')})`), 'SPEI 4471')
    assert.equal(num(order('Tere', 'count(*)')), 1)
    await ctx.close()
})

test('Turno completo: Luna, Memo, Dani, Luis y Sofía', async (browser) => {
    reset()
    const { page, ctx } = await T.session(browser)
    await row(page, 'Dani').waitFor()
    // Sofía mientras Dani se prepara; se deja a medias para consultar a Memo.
    await newOrder(page)
    await add(page, 'Doble queso')
    await setName(page, 'Sofía')
    await backToQueue(page)
    await openRow(page, 'Memo')
    assert.match(await page.locator('.tk-detail').innerText(), /Falta cobrar \$95\.00/)
    await page.getByRole('button', { name: 'Seguir con el borrador' }).click()
    assert.equal(await page.getByPlaceholder('Nombre (opcional)').inputValue(), 'Sofía')
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Seguir con el borrador' }).click()
    assert.equal(await page.getByPlaceholder('Nombre (opcional)').inputValue(), 'Sofía', 'el borrador sobrevive a recargar')
    await cobrar(page)
    await press(page, ['2', '0', '0'])
    await confirm(page)
    assert.match(await page.locator('.tk-change').innerText(), /\$75\.00/)
    await page.getByRole('button', { name: 'Cambio entregado' }).click()
    await sqlUntil(order('Dani', 'status'), 'IN_PREP')
    // Adelantar a Sofía y deshacer.
    await page.getByRole('button', { name: 'Reordenar' }).click()
    const waiting = () => one("select string_agg(customer_name, ',' order by queue_at) from orders where status='OPEN'")
    await until(waiting, 'Luis,Sofía', 'orden de llegada')
    await page.getByRole('button', { name: 'Adelantar 45 Sofía' }).click()
    await until(waiting, 'Sofía,Luis', 'Sofía adelantada')
    await page.getByRole('button', { name: 'Deshacer' }).click()
    await until(waiting, 'Luis,Sofía', 'deshacer')
    assert.equal(one(paysOf('Sofía')), 'cash 125 200', 'mover no toca el pago')
    await page.getByRole('button', { name: 'Volver a mi fila' }).click()
    // Luna no llega: se cobra y entrega a Memo.
    await openRow(page, 'Memo')
    await main(page).click()
    await page.getByRole('button', { name: 'Exacto' }).waitFor()
    await confirm(page)
    await until(() => main(page).innerText(), 'Entregar 42 Memo', 'tras cobrar ofrece entregar')
    await main(page).click()
    await sqlUntil(order('Memo', 'status'), 'CLOSED', 'entregado y pagado: cerrado')
    await sqlUntil(order('Luna', 'status'), 'READY', 'Luna sigue lista')
    assert.equal(one(paysOf('Memo')), 'cash 95 95')
    await until(() => row(page, 'Memo').count(), 0, 'Memo sale de la fila')
    // Extra en una cuenta pagada: solo se cobra la diferencia.
    await openRow(page, 'Dani')
    await page.getByRole('button', { name: 'Agregar productos' }).click()
    await add(page, 'Papas a la francesa')
    await page.locator('.tk-ticket__foot button', { hasText: 'Agregar a la comanda' }).click()
    await until(() => page.locator('.tk-detail .tk-warn').innerText().then((s) => s.replace(/\s+/g, ' ')), 'Falta cobrar $45.00', 'saldo de lo nuevo')
    await page.getByRole('button', { name: 'Cobrar ahora' }).click()
    assert.match(await page.locator('.tk-pay__bill .tk-sum').innerText(), /\$45\.00/)
    await confirm(page)
    await until(() => one(paysOf('Dani')), 'cash 163 -, cash 45 45', 'dos pagos, sin repetir el primero')
    await sqlUntil(order('Dani', 'status'), 'IN_PREP')
    // Dani listo y entregado; el siguiente se empieza desde la lista.
    await openRow(page, 'Dani')
    await main(page).click()
    await sqlUntil(order('Dani', 'status'), 'READY')
    await row(page, 'Luis').locator('.tk-row__go').click()
    await sqlUntil(order('Luis', 'status'), 'IN_PREP')
    await openRow(page, 'Dani')
    await main(page).click()
    await sqlUntil(order('Dani', 'status'), 'CLOSED')
    assert.equal(num("select count(*) from payments where status='paid'"), 5)
    assert.deepEqual(page.errors, [])
    await ctx.close()
})

test('Sin internet: la venta se guarda en el equipo y se sube una sola vez', async (browser) => {
    reset()
    const { page, ctx } = await T.session(browser)
    await row(page, 'Dani').waitFor()
    await T.sleep(1500)
    await ctx.setOffline(true)
    await page.evaluate(() => window.dispatchEvent(new Event('offline')))
    await newOrder(page)
    await add(page, 'Hawaiana')
    await setName(page, 'Nora')
    await cobrar(page)
    await confirm(page)
    await row(page, 'Nora').waitFor()
    assert.match(await row(page, 'Nora').innerText(), /por subir/i)
    await row(page, 'Dani').locator('.tk-row__go').click()
    assert.equal(num(order('Nora', 'count(*)')), 0)
    await ctx.setOffline(false)
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await until(() => num(order('Nora', 'count(*)')), 1, 'sube la venta', 30000)
    await until(() => one(paysOf('Nora')), 'cash 118 118', 'sube el pago', 30000)
    await sqlUntil(order('Dani', 'status'), 'READY', 'sube el avance')
    await until(() => row(page, 'Nora').innerText().then((s) => /por subir/i.test(s)), false, 'quita la marca', 30000)
    assert.equal(num(order('Nora', 'count(*)')), 1)
    await ctx.close()
})

test('Dos equipos: el segundo no pisa el avance ni reordena a ciegas', async (browser) => {
    reset()
    const a = await T.session(browser)
    const b = await T.session(browser)
    await row(a.page, 'Luis').waitFor()
    await row(b.page, 'Luis').waitFor()
    await row(a.page, 'Luis').locator('.tk-row__go').click()
    await sqlUntil(order('Luis', 'status'), 'IN_PREP')
    const quick = row(b.page, 'Luis').locator('.tk-row__go')
    if (await quick.count() && (await quick.innerText()) === 'Empezar') await quick.click()
    await T.sleep(1500)
    await sqlUntil(order('Luis', 'status'), 'IN_PREP', 'no retrocede ni avanza dos veces')
    assert.equal(num("select count(*) from payments where order_id in (" + order('Luis', 'id') + ")"), 0)
    await a.ctx.close()
    await b.ctx.close()
})

test('Sin permiso de preparar: se explica y no se puede marcar listo', async (browser) => {
    reset()
    psql(`update businesses set permission_overrides = permission_overrides - 'order:change_status' where id='${A()}';`)
    const { page, ctx } = await T.session(browser)
    await openRow(page, 'Dani')
    assert.equal(await main(page).isDisabled(), true)
    assert.match(await page.locator('.tk-detail__foot').innerText(), /Preparar pedidos/)
    assert.equal(await row(page, 'Dani').locator('.tk-row__go').count(), 0)
    await ctx.close()
})

test('Fila vacía abre la carta; 1, 5 y 40 pedidos se muestran completos', async (browser) => {
    reset('--vacio')
    psql(`insert into cash_registers(business_id,branch_id,status,opened_by,opening_amount)
          select '${A()}', id, 'open', (select id from auth.users where email='cajero@demo.test'), 500 from branches where business_id='${A()}' and is_default;`)
    const { page, ctx } = await T.session(browser)
    await page.locator('.tk-product').first().waitFor()
    for (const n of [1, 5, 40]) {
        psql(`delete from payments; delete from order_items; delete from orders;
          insert into orders(business_id,branch_id,folio,status,service_type,customer_name,table_number,subtotal_snapshot,total_snapshot,created_by,created_at,queue_at,call_number,tracks_prep)
          select '${A()}', b.id, 'GOS-'||lpad(g::text,6,'0'), 'OPEN', 'takeaway', 'Cliente '||g, 'Cliente '||g, 95, 95,
                 (select id from auth.users where email='cajero@demo.test'), now()-((60-g)||' seconds')::interval, now()-((60-g)||' seconds')::interval, g, true
          from branches b, generate_series(1,${n}) g where b.business_id='${A()}' and b.is_default;`)
        await page.goto(T.BASE + '/dashboard/truck', { waitUntil: 'networkidle' })
        await until(() => page.locator('.tk-row').count(), n, `${n} pedidos`)
    }
    await page.locator('.tk-row').last().scrollIntoViewIfNeeded()
    assert.equal(await page.locator('.tk-list__foot button').isVisible(), true)
    await ctx.close()
})

test('Turno cerrado: abrirlo regresa a Mi fila', async (browser) => {
    reset('--vacio')
    const { page, ctx } = await T.session(browser)
    await page.getByRole('link', { name: 'Abrir turno' }).click()
    await page.locator('#co-open').fill('500')
    await page.getByRole('button', { name: 'Abrir caja' }).click()
    await until(() => new URL(page.url()).pathname, '/dashboard/truck', 'vuelve a la estación')
    await ctx.close()
})

test('Recargar mientras se cobra no duplica la venta', async (browser) => {
    reset()
    const { page, ctx } = await T.session(browser)
    await newOrder(page)
    await add(page, 'Hawaiana')
    await setName(page, 'Iván')
    await cobrar(page)
    // El servidor recibe la venta, pero la respuesta nunca llega a la pantalla.
    let sent = 0
    await page.route('**/rpc/pos_create_order', async (route) => { await route.fetch(); sent += 1 })
    await confirm(page)
    await until(() => num(order('Iván', 'count(*)')), 1, 'la venta llegó')
    await page.unroute('**/rpc/pos_create_order')
    await page.reload({ waitUntil: 'networkidle' })
    await T.sleep(1500)
    const resume = page.getByRole('button', { name: 'Seguir con el borrador' })
    if (await resume.count()) {
        await resume.click()
        await cobrar(page)
        await confirm(page)
    }
    await T.sleep(4000)
    assert.ok(sent >= 1)
    assert.equal(num(order('Iván', 'count(*)')), 1)
    assert.equal(one(paysOf('Iván')), 'cash 118 118')
    await ctx.close()
})

test('Historial muestra el pago y «en curso» no cuenta lo entregado', async (browser) => {
    reset()
    const id = one(order('Luna', 'id'))
    const owner = await T.session(browser, { who: 'owner', truck: false })
    await owner.page.goto(`${T.BASE}/dashboard/orders?open=${id}`, { waitUntil: 'networkidle' })
    await owner.page.getByRole('dialog').waitFor()
    await owner.page.waitForTimeout(800)
    const detail = await owner.page.getByRole('dialog').innerText()
    assert.doesNotMatch(detail, /Sin pagos registrados/)
    assert.match(detail, /Tarjeta/i)
    psql(`update orders set status='DELIVERED' where id='${one(order('Memo', 'id'))}';`)
    await owner.page.goto(T.BASE + '/dashboard', { waitUntil: 'networkidle' })
    const card = owner.page.locator('.ui-stat, .ui-stat-card', { hasText: 'Órdenes en curso' }).first()
    await until(() => card.innerText().then((s) => (s.match(/\d+/) || [''])[0]), 3, 'Luna, Dani y Luis; Memo ya se entregó')
    await owner.ctx.close()
})

const browser = await T.launch()
let failed = 0
for (const c of cases) {
    if (only && !c.name.toLowerCase().includes(only.toLowerCase())) continue
    try {
        await c.fn(browser)
        console.log('ok    ', c.name)
    } catch (error) {
        failed += 1
        console.log('FALLA ', c.name, '\n      ', String(error.message).split('\n').slice(0, 6).join('\n       '))
    } finally {
        for (const ctx of browser.contexts()) await ctx.close()
    }
}
await browser.close()
console.log(failed ? `${failed} fallaron` : 'Todo pasó')
process.exit(failed ? 1 : 0)
