// Recorridos en navegador contra la app LOCAL (datos ficticios; base recién sembrada).
// Requiere playwright-core (NODE_PATH) y Microsoft Edge. Capturas en SHOTS (por omisión, carpeta temporal).
const { chromium } = require('playwright-core')
const path = require('path')
const os = require('os')
const fs = require('fs')

const BASE = process.env.APP_URL || 'http://127.0.0.1:3200'
const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'gastro-e2e')
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(BASE)) throw new Error('Solo contra la app local')

let psql
const sql = (q) => psql(q)
const results = []
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until(fn, label, ms = 12000) {
    const end = Date.now() + ms
    let last
    while (Date.now() < end) {
        last = await fn()
        if (last) return last
        await sleep(250)
    }
    throw new Error(`no ocurrió: ${label} (último: ${JSON.stringify(last)})`)
}
async function step(name, fn) {
    try { await fn(); results.push(['OK', name]); console.log('OK   ' + name) }
    catch (e) { results.push(['FAIL', name]); console.log('FAIL ' + name + ' — ' + String(e.message).split('\n')[0]) }
}

async function session(browser, who, viewport = { width: 1366, height: 768 }) {
    const ctx = await browser.newContext({ viewport, hasTouch: viewport.width <= 1180, locale: 'es-MX' })
    const page = await ctx.newPage()
    page.setDefaultTimeout(10000)
    page.errors = []
    page.on('pageerror', (e) => page.errors.push(e.message))
    await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
    await page.fill('input[type="email"]', `${who}@demo.test`)
    await page.fill('input[type="password"]', 'Demo1234!')
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 }), page.click('button[type="submit"]')])
    return { ctx, page }
}

const lastOrder = () => {
    const [id, folio, status, total, paid, isPaid, added] = sql(
        "select id, folio, status, total_snapshot, paid_total, is_paid, items_added_at is not null from orders order by created_at desc limit 1").split('|')
    return { id, folio, status, total: Number(total), paid: Number(paid), isPaid: isPaid === 't', added: added === 't' }
}
const orderById = (id) => {
    const [status, total, paid] = sql(`select status, total_snapshot, paid_total from orders where id='${id}'`).split('|')
    return { status, total: Number(total), paid: Number(paid) }
}
const orderCount = () => Number(sql('select count(*) from orders'))

;(async () => {
    psql = (await import('file://' + path.resolve(__dirname, '../../docker/local/env.mjs'))).psql
    fs.mkdirSync(SHOTS, { recursive: true })
    const browser = await chromium.launch({ channel: 'msedge', headless: true })
    const cashier = await session(browser, 'cajero')
    const kitchen = await session(browser, 'cocina')
    const p = cashier.page
    const k = kitchen.page

    // Pantallas de menos de 1500 px: «Vender» y «Cuentas» son dos vistas del mismo POS.
    const sell = () => p.locator('.till-bar').getByRole('button', { name: 'Vender' }).click()
    const accounts = () => p.locator('.till-bar__accounts').click()
    const add = async (name) => { await sell(); await p.locator('.pos-product-grid').getByText(name, { exact: true }).first().click() }
    const card = (folio) => p.locator('.pos-sidebar-card', { hasText: folio }).first()
    const onCard = async (folio) => { await accounts(); return card(folio) }
    const dismissAfterSale = async () => {
        const skip = p.getByRole('button', { name: /^(No|No, nueva venta|Nueva venta|Cerrar)$/ }).first()
        if (await skip.isVisible({ timeout: 2500 }).catch(() => false)) await skip.click()
        await sleep(300)
    }
    const confirmPayment = async () => {
        await p.getByRole('button', { name: 'Exacto' }).click()
        await p.locator('button.pay-confirm').click()
        await sleep(600)
        await dismissAfterSale()
    }
    const saveAccount = async () => {
        const before = orderCount()
        await p.locator('button.pos-action-kitchen').click()
        await until(() => orderCount() > before, 'se guardó la cuenta')
        return lastOrder()
    }
    const advance = async (folio, label) => {
        await k.locator(`article[aria-label="Comanda ${folio}"]`).getByRole('button', { name: label }).click()
        await sleep(400)
    }
    const prepare = async (o) => { for (const l of ['Empezar a preparar', 'Marcar como lista']) await advance(o.folio, l) }

    await step('abrir turno de caja', async () => {
        await p.goto(BASE + '/dashboard/cash', { waitUntil: 'networkidle' })
        await p.fill('#co-open', '500')
        await p.getByRole('button', { name: 'Abrir caja' }).click()
        await until(() => Number(sql("select count(*) from cash_registers where status='open'")) === 1, 'turno abierto')
    })
    await p.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
    await k.goto(BASE + '/dashboard/kitchen', { waitUntil: 'load' })

    await step('venta directa: cobrada y en cocina', async () => {
        const before = orderCount()
        await add('Refresco')
        await p.locator('.pos-action-pay').click()
        await confirmPayment()
        await until(() => orderCount() === before + 1, 'una venta')
        const o = await until(() => { const x = lastOrder(); return x.isPaid && x }, 'pagada')
        if (o.status !== 'IN_PREP' || o.total !== 30) throw new Error(`estado ${o.status} total ${o.total}`)
        await k.locator(`article[aria-label="Comanda ${o.folio}"]`).waitFor()
        // F3: ya cobrada, su tarjeta en Abiertas no ofrece cobrar de nuevo
        await (await onCard(o.folio)).waitFor()
        if (await card(o.folio).getByRole('button', { name: /^Cobrar/ }).count()) throw new Error('la venta cobrada ofrece Cobrar')
    })

    let open
    await step('cuenta abierta: llega a cocina', async () => {
        await add('Horchata')
        open = await saveAccount()
        if (open.status !== 'OPEN' || open.isPaid) throw new Error(open.status)
        await k.locator(`article[aria-label="Comanda ${open.folio}"]`).waitFor()
    })
    await step('cobrar antes de preparar no la quita de cocina', async () => {
        await (await onCard(open.folio)).getByRole('button', { name: /^Cobrar/ }).click()
        await confirmPayment()
        await until(() => orderById(open.id).paid === 25, 'cobrada')
        if (orderById(open.id).status !== 'OPEN') throw new Error(orderById(open.id).status)
        await k.locator(`article[aria-label="Comanda ${open.folio}"]`).waitFor()
        await (await onCard(open.folio)).getByText(/Pagada/).waitFor()
    })
    await step('agregar después: regresa a cocina marcada como nueva y se cobra la diferencia', async () => {
        await prepare(open)
        await (await onCard(open.folio)).locator('.pos-card-identity').click()
        await add('Refresco')
        await p.locator('button.pos-action-kitchen').click()
        await until(() => orderById(open.id).status === 'OPEN' && orderById(open.id).total === 55, 'regresó a cocina con total 55')
        await k.locator(`article[aria-label="Comanda ${open.folio}"]`).getByText('Nuevo').waitFor()
        await (await onCard(open.folio)).getByRole('button', { name: /^Cobrar/ }).click()
        await confirmPayment()
        await until(() => orderById(open.id).paid === 55, 'diferencia cobrada')
        await prepare(open)
        await advance(open.folio, 'Marcar entregada')
        await until(() => orderById(open.id).status === 'CLOSED', 'finalizada')
    })
    await step('entregada sin cobrar sigue visible y se cobra', async () => {
        await add('Horchata')
        const o = await saveAccount()
        await prepare(o)
        await advance(o.folio, 'Marcar entregada')
        await (await onCard(o.folio)).getByText(/por cobrar/).waitFor()
        await (await onCard(o.folio)).getByRole('button', { name: /^Cobrar/ }).click()
        await confirmPayment()
        await until(() => orderById(o.id).status === 'CLOSED', 'cobrada y finalizada')
    })
    await step('cobrar con productos sin enviar no los descarta', async () => {
        await add('Horchata')
        const o = await saveAccount()
        await (await onCard(o.folio)).locator('.pos-card-identity').click()
        await add('Refresco')
        await (await onCard(o.folio)).getByRole('button', { name: /^Cobrar/ }).click()
        await p.getByText(/productos sin enviar/).first().waitFor()
        if (await p.locator('button.pay-confirm').isVisible()) throw new Error('abrió el cobro')
        await sell()
        await p.locator('.pos-order-items .order-item').first().waitFor()
        await p.locator('button.pos-action-kitchen').click()
        await until(() => orderById(o.id).total === 55, 'enviado')
    })
    await step('cajero sin permiso no ve cancelar ni descuento', async () => {
        sql("update businesses set permission_overrides='{}' where name='Demo Restaurante A'")
        await p.reload({ waitUntil: 'networkidle' })
        await accounts()
        await p.locator('.pos-sidebar-card').first().waitFor()
        if (await p.getByRole('button', { name: 'Cancelar orden' }).count()) throw new Error('hay botón de cancelar')
        await add('Horchata')
        await p.locator('.pos-action-pay').click()
        await p.locator('button.pay-confirm').waitFor()
        if (await p.getByText('Agregar descuento').isVisible()) throw new Error('ofrece descuento')
        await p.reload({ waitUntil: 'networkidle' })
    })
    await step('venta rápida: producto, cobrar y confirmar (3 toques, efectivo exacto)', async () => {
        const before = orderCount()
        await add('Horchata')
        await p.locator('.pos-action-pay').click()
        await p.locator('button.pay-confirm').click()
        await until(() => orderCount() === before + 1 && lastOrder().isPaid, 'venta exacta')
        await sleep(600)
        await dismissAfterSale()
    })
    await step('sin internet: la venta se sube una sola vez al volver', async () => {
        const before = orderCount()
        await sleep(1500)
        await cashier.ctx.setOffline(true)
        await add('Horchata')
        await p.locator('.pos-action-pay').click()
        await confirmPayment()
        if (orderCount() !== before) throw new Error('subió sin red')
        await cashier.ctx.setOffline(false)
        await until(() => orderCount() === before + 1 && lastOrder().isPaid, 'se subió', 30000)
        await sleep(2500)
        if (orderCount() !== before + 1) throw new Error('duplicada')
        const o = lastOrder()
        if (Number(sql(`select count(*) from payments where order_id='${o.id}'`)) !== 1) throw new Error('pago duplicado')
    })

    for (const [w, h] of [[1366, 768], [1024, 704], [390, 844]]) {
        await step(`sin desbordamiento horizontal ni errores ${w}x${h}`, async () => {
            for (const [who, page, url] of [['pos', p, '/dashboard/pos'], ['cocina', k, '/dashboard/kitchen']]) {
                await page.setViewportSize({ width: w, height: h })
                await page.goto(BASE + url, { waitUntil: 'load' })
                await sleep(1500)
                await page.screenshot({ path: path.join(SHOTS, `${who}_${w}x${h}.png`) })
                if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error(`${who} se desborda`)
                if (page.errors.length) throw new Error(page.errors[0])
            }
        })
    }

    await browser.close()
    const failed = results.filter((r) => r[0] === 'FAIL').length
    console.log(`\n${results.length - failed}/${results.length} recorridos correctos. Capturas: ${SHOTS}`)
    process.exit(failed ? 1 : 0)
})()
