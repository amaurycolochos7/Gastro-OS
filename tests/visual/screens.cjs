// Capturas de POS, carrito, cobro, cuentas, cocina y caja con datos FICTICIOS, contra la app local.
// Uso: APP_URL=http://127.0.0.1:3200 LABEL=despues node tests/visual/screens.cjs   (base recién sembrada)
const { chromium } = require('playwright-core')
const path = require('path')
const fs = require('fs')

const BASE = process.env.APP_URL || 'http://127.0.0.1:3200'
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(BASE)) throw new Error('Solo contra la app local')
const LABEL = process.env.LABEL || 'despues'
const OUT = path.resolve(__dirname, '../../docs/entrega-capturas', LABEL)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const SIZES = [['movil', 390, 844], ['tablet-vertical', 768, 1024], ['tablet', 1024, 704], ['escritorio', 1366, 768]]
const MENU = ['Hamburguesa clásica', 'Hamburguesa doble', 'Hamburguesa BBQ', 'Tacos de birria (3)', 'Quesadilla', 'Papas a la francesa', 'Aros de cebolla', 'Hot dog', 'Torta cubana', 'Nachos con queso']

async function prepare() {
    const h = await import('file://' + path.resolve(__dirname, '../db/helpers.mjs'))
    const w = await h.world()
    const cashier = await h.as('cajero')
    const burgers = await h.one(h.service.from('products').select('id, name').eq('business_id', w.A).like('name', 'Hamburguesa%').order('name'))
    if (burgers.some((b) => b.name === 'Hamburguesa 01')) {
        for (let i = 0; i < burgers.length; i++) {
            const patch = i < MENU.length ? { name: MENU[i] } : { deleted_at: new Date().toISOString() }
            await h.one(h.service.from('products').update(patch).eq('id', burgers[i].id))
        }
    }
    await h.register(cashier, w.A, w.mainA)
    const have = await h.one(h.service.from('orders').select('id').eq('business_id', w.A))
    if (!have.length) {
        const prods = await h.one(h.service.from('products').select('*').eq('business_id', w.A).eq('active', true))
        const by = (n) => prods.find((p) => p.name === n)
        const make = async (label, names, status, extra = {}) => {
            const o = await h.makeOrder(cashier, w.A, w.mainA, names.map(by))
            const id = typeof o === 'string' ? o : o.id
            await h.one(h.service.from('orders').update({ table_number: label, status, ...extra }).eq('id', id))
        }
        await make('Mesa 4', ['Hamburguesa doble', 'Papas a la francesa', 'Refresco'], 'OPEN')
        await make('Ana', ['Tacos de birria (3)', 'Horchata'], 'IN_PREP')
        await make('Mesa 2', ['Quesadilla', 'Nachos con queso', 'Refresco'], 'READY')
        await make('Luis', ['Torta cubana', 'Aros de cebolla'], 'OPEN', { service_type: 'delivery', delivery_address: 'Calle Ficticia 123', customer_name: 'Luis' })
        await make('Mesa 7', ['Hot dog', 'Hot dog', 'Refresco'], 'IN_PREP')
    }
}

async function login(browser, who, w, h) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w <= 1180, locale: 'es-MX', serviceWorkers: 'block' })
    const page = await ctx.newPage()
    page.setDefaultTimeout(15000)
    await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
    await page.fill('input[type="email"]', who + '@demo.test')
    await page.fill('input[type="password"]', 'Demo1234!')
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 }), page.click('button[type="submit"]')])
    return { ctx, page }
}

;(async () => {
    fs.mkdirSync(OUT, { recursive: true })
    await prepare()
    const browser = await chromium.launch({ channel: 'msedge', headless: true })
    const problems = []
    for (const [size, w, h] of SIZES) {
        const { ctx, page } = await login(browser, 'cajero', w, h)
        const phone = w <= 768
        const shot = async (name) => {
            await sleep(700)
            await page.screenshot({ path: path.join(OUT, `${name}-${size}.png`) })
            const over = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
            if (over) problems.push(`${name}-${size}: desbordamiento horizontal`)
        }
        const tab = (re) => page.locator('.pos-tabs-mobile button', { hasText: re }).click()
        const add = (n) => page.locator('.pos-product-grid').getByText(n, { exact: true }).first().click()
        await page.goto(BASE + '/dashboard/pos', { waitUntil: 'load' })
        await page.locator('.pos-product-grid').waitFor()
        await sleep(1500)
        await shot('pos')
        await add('Hamburguesa doble'); await sleep(200); await add('Papas a la francesa'); await sleep(200); await add('Refresco'); await sleep(200); await add('Refresco')
        await shot('pos-con-productos')
        if (phone) await tab(/Orden/)
        await shot('carrito')
        await page.locator('.pos-action-pay').click()
        await shot('cobro')
        await page.goto(BASE + '/dashboard/pos', { waitUntil: 'load' })
        await page.locator('.pos-product-grid').waitFor({ state: 'attached' })
        if (phone) await tab(/Abiertas|Órdenes|Cuentas/)
        else if (await page.locator('.till-bar__accounts').isVisible().catch(() => false)) await page.locator('.till-bar__accounts').click()
        await page.locator('.pos-sidebar-card').first().waitFor()
        await shot('cuentas')
        await page.goto(BASE + '/dashboard/cash', { waitUntil: 'load' })
        await sleep(1500)
        await shot('caja')
        await ctx.close()
        const k = await login(browser, 'cocina', w, h)
        await k.page.goto(BASE + '/dashboard/kitchen', { waitUntil: 'load' })
        await k.page.locator('.kds-ticket').first().waitFor({ state: 'attached' })
        await sleep(1000)
        await k.page.screenshot({ path: path.join(OUT, `cocina-${size}.png`) })
        await k.ctx.close()
    }
    await browser.close()
    console.log(problems.length ? problems.join('\n') : 'sin desbordamientos')
    process.exit(0)
})()
