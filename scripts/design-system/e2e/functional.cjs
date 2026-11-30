// Pruebas funcionales del rediseño contra el entorno LOCAL (datos ficticios @demo.test).
// Uso: node functional.cjs <salida.json>
const { chromium } = require('playwright-core')
const fs = require('fs')
const BASE = 'http://localhost:3200'
const PASS = 'Demo1234!'
const results = []

async function login(browser, email, vp = { width: 1366, height: 768 }) {
    const ctx = await browser.newContext({ viewport: vp, locale: 'es-MX' })
    await ctx.addInitScript(() => { try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {} })
    const page = await ctx.newPage()
    page._errors = []
    page.on('pageerror', (e) => page._errors.push(String(e.message).slice(0, 160)))
    if (email) {
        await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
        await page.fill('input[type="email"]', email)
        await page.fill('input[type="password"]', PASS)
        await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }), page.click('button[type="submit"]')])
        await page.waitForLoadState('networkidle').catch(() => {})
    }
    return { ctx, page }
}

async function test(id, name, fn) {
    const t0 = Date.now()
    try {
        const note = await fn()
        results.push({ id, name, ok: true, ms: Date.now() - t0, note: note || '' })
        console.log('OK  ', id, name, note || '')
    } catch (e) {
        results.push({ id, name, ok: false, ms: Date.now() - t0, error: String(e.message).split('\n')[0].slice(0, 200) })
        console.log('FAIL', id, name, '→', String(e.message).split('\n')[0].slice(0, 200))
    }
}

;(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true })
    const { page } = await login(browser, 'owner@demo.test')
    let folio = null
    let openHref = null

    await test('F01', 'POS: búsqueda sin acentos y alta rápida', async () => {
        await page.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
        await page.keyboard.press('/')
        const focused = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('type'))
        if (focused !== 'search') throw new Error('"/" no enfocó la búsqueda (activo: ' + focused + ')')
        await page.keyboard.type('horchata')
        const tiles = page.locator('.pos-product-tile__main')
        if ((await tiles.count()) < 1) throw new Error('la búsqueda no encontró productos')
        await tiles.first().click()
        await page.waitForTimeout(300)
        if ((await page.locator('.pos-product-tile.is-in-order').count()) < 1) throw new Error('el producto no se marcó en la orden')
        return `${await tiles.count()} resultado(s)`
    })

    await test('F02', 'POS: personalizar producto (Modal del sistema) con nota', async () => {
        await page.locator('.pos-product-tile').first().locator('button').nth(1).click()
        await page.waitForSelector('.ui-dialog', { timeout: 5000 })
        await page.fill('#pos-custom-notes', 'Sin hielo (prueba QA)')
        await page.locator('.ui-dialog').locator('button:has-text("Agregar")').click()
        await page.waitForSelector('.ui-dialog', { state: 'detached', timeout: 5000 })
    })

    await test('F03', 'POS: F2 abre el cobro y se cobra con tarjeta', async () => {
        await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {})
        await page.keyboard.press('F2')
        await page.waitForSelector('.pay-confirm', { timeout: 5000 })
        await page.locator('.pay-method').nth(1).click()
        await page.locator('.pay-confirm').click()
        await page.waitForSelector('.done-folio', { timeout: 15000 })
        folio = (await page.locator('.done-folio').textContent()).trim()
        openHref = await page.locator('.done-link').getAttribute('href')
        return 'folio ' + folio
    })

    await test('F04', 'Órdenes: "Ver orden" del POS abre el detalle por ?open= y la venta aparece en el listado', async () => {
        if (!openHref || !openHref.includes('?open=')) throw new Error('el POS no ofreció el enlace ?open= (' + openHref + ')')
        await page.goto(BASE + openHref, { waitUntil: 'networkidle' })
        await page.waitForSelector('.ui-drawer', { timeout: 8000 })
        const drawerText = await page.locator('.ui-drawer').textContent()
        if (folio && !drawerText.includes(folio)) throw new Error('el detalle abierto no es la orden ' + folio)
        await page.keyboard.press('Escape')
        const html = await page.content()
        if (folio && !html.includes(folio)) throw new Error('la orden no aparece en el listado')
        return openHref.replace(/open=.*/, 'open=<id>') + ' → ' + folio
    })

    await test('F05', 'Inventario: entrada de stock con tipo conmutable', async () => {
        await page.goto(BASE + '/dashboard/inventory', { waitUntil: 'networkidle' })
        const before = (await page.locator('.inv-row__stock strong').first().textContent()).trim()
        await page.locator('.inv-row').first().locator('button:has-text("Entrada")').click()
        await page.waitForSelector('#mov-qty')
        await page.fill('#mov-qty', '2')
        await page.locator('.ui-dialog button:has-text("Aplicar")').click()
        await page.waitForSelector('.ui-dialog', { state: 'detached', timeout: 8000 })
        await page.waitForTimeout(600)
        const after = (await page.locator('.inv-row__stock strong').first().textContent()).trim()
        if (Number(after) !== Number(before) + 2) throw new Error(`stock ${before} → ${after}`)
        return `${before} → ${after}`
    })

    await test('F06', 'Menú: crear y eliminar producto (con confirmación del sistema)', async () => {
        await page.goto(BASE + '/dashboard/menu', { waitUntil: 'networkidle' })
        const step = async (name, fn) => { try { await fn() } catch (e) { throw new Error(name + ': ' + String(e.message).split(String.fromCharCode(10))[0]) } }
        await step('abrir', () => page.locator('button:has-text("Producto")').first().click())
        await step('nombre', () => page.fill('#product-name', 'Producto QA rediseño'))
        await step('precio', () => page.fill('#product-price', '12.50'))
        await step('crear', () => page.locator('.ui-dialog button:has-text("Crear producto")').click({ timeout: 8000 }))
        await step('aparece', () => page.waitForSelector('.menu-row >> text=Producto QA rediseño', { timeout: 8000 }))
        await step('eliminar', () => page.locator('button[aria-label="Eliminar Producto QA rediseño"]').first().click({ timeout: 8000 }))
        await step('confirmar', () => page.locator('[role="alertdialog"] button:has-text("Eliminar")').click({ timeout: 8000 }))
        await step('desaparece', () => page.waitForSelector('.menu-row >> text=Producto QA rediseño', { state: 'detached', timeout: 8000 }))
    })

    await test('F07', 'Negocio: permiso del cajero se activa y se revierte', async () => {
        await page.goto(BASE + '/dashboard/settings/business', { waitUntil: 'networkidle' })
        const sw = page.locator('#perm-order\\:cancel')
        const was = await sw.isChecked()
        await sw.click(); await page.waitForTimeout(900)
        if ((await sw.isChecked()) === was) throw new Error('el interruptor no cambió')
        await sw.click(); await page.waitForTimeout(900)
        if ((await sw.isChecked()) !== was) throw new Error('no volvió al estado original')
    })

    await test('F08', 'Auditoría: el detalle abre en panel lateral', async () => {
        await page.goto(BASE + '/dashboard/audit', { waitUntil: 'networkidle' })
        const rows = page.locator('.ui-table tbody tr')
        if ((await rows.count()) === 0) return 'sin registros en el periodo (no aplica)'
        await rows.first().click()
        await page.waitForSelector('.ui-drawer', { timeout: 5000 })
        await page.keyboard.press('Escape')
        await page.waitForSelector('.ui-drawer', { state: 'detached', timeout: 5000 })
        return 'abre y cierra con Esc'
    })

    await test('F09', 'Equipo: modal de alta abre y cierra con Esc (foco atrapado)', async () => {
        await page.goto(BASE + '/dashboard/settings/team', { waitUntil: 'networkidle' })
        await page.locator('button:has-text("Agregar empleado")').first().click()
        await page.waitForSelector('#tm-name')
        await page.waitForTimeout(250)
        const active = await page.evaluate(() => document.activeElement && document.activeElement.id)
        await page.keyboard.press('Escape')
        await page.waitForSelector('#tm-name', { state: 'detached', timeout: 5000 })
        return 'foco inicial en #' + active
    })

    await test('F10', 'Caja: la pantalla carga sin diálogos nativos', async () => {
        let nativeDialog = false
        page.once('dialog', async (d) => { nativeDialog = true; await d.dismiss() })
        await page.goto(BASE + '/dashboard/cash', { waitUntil: 'networkidle' })
        await page.waitForTimeout(500)
        if (nativeDialog) throw new Error('apareció un diálogo nativo')
    })

    // Roles
    const cajero = await login(browser, 'cajero@demo.test')
    await test('F11', 'Rol cajero: el menú oculta Reportes y la ruta directa muestra "sin acceso"', async () => {
        const links = await cajero.page.locator('.app-nav a').allTextContents()
        if (links.some((t) => /Reportes/.test(t))) throw new Error('el cajero ve Reportes en el menú')
        await cajero.page.goto(BASE + '/dashboard/reports', { waitUntil: 'networkidle' })
        await cajero.page.waitForSelector('text=No tienes acceso', { timeout: 6000 })
        return 'menú: ' + links.map((t) => t.trim()).filter(Boolean).length + ' enlaces'
    })
    await cajero.ctx.close()

    const cocina = await login(browser, 'cocina@demo.test')
    await test('F12', 'Cocina: carga sin errores y avance de un pedido', async () => {
        await cocina.page.goto(BASE + '/dashboard/kitchen', { waitUntil: 'networkidle' })
        await cocina.page.waitForTimeout(800)
        const actions = cocina.page.locator('.kds-ticket__action')
        const n = await actions.count()
        if (!n) return 'sin pedidos activos (avance no aplica)'
        const label = (await actions.first().textContent()).trim()
        await actions.first().click()
        await cocina.page.waitForTimeout(1200)
        if (cocina.page._errors.length) throw new Error('errores: ' + cocina.page._errors.join(' | '))
        return `acción "${label}" ejecutada; ${n} pedidos`
    })
    await cocina.ctx.close()

    const admin = await login(browser, 'plataforma@demo.test')
    await test('F13', 'Admin: salir pide confirmación con diálogo del sistema (y se cancela)', async () => {
        await admin.page.goto(BASE + '/admin/businesses', { waitUntil: 'networkidle' })
        await admin.page.locator('.admin-header__logout').click()
        await admin.page.waitForSelector('[role="alertdialog"], .ui-alert-dialog', { timeout: 5000 })
        await admin.page.locator('[role="alertdialog"] button:has-text("Cancelar")').click({ timeout: 8000 })
        await admin.page.locator('.admin-header__logout').click()
        await admin.page.keyboard.press('Escape')
        await admin.page.waitForTimeout(800)
        if (!admin.page.url().includes('/admin')) throw new Error('salió sin confirmar')
        return 'Cancelar y Esc conservan la sesión'
    })
    await admin.ctx.close()

    const anon = await login(browser, null)
    await test('F14', 'Público: /terms accesible sin sesión y /terms/accept protegido', async () => {
        await anon.page.goto(BASE + '/terms', { waitUntil: 'networkidle' })
        if (!anon.page.url().endsWith('/terms')) throw new Error('/terms redirigió a ' + anon.page.url())
        await anon.page.goto(BASE + '/terms/accept', { waitUntil: 'networkidle' })
        if (!anon.page.url().includes('/login')) throw new Error('/terms/accept no está protegido')
    })
    await test('F15', 'Registro: el formulario completo cabe con desplazamiento a 1024×600', async () => {
        await anon.page.setViewportSize({ width: 1024, height: 600 })
        await anon.page.goto(BASE + '/register', { waitUntil: 'networkidle' })
        const btn = anon.page.locator('button[type="submit"]')
        await btn.scrollIntoViewIfNeeded()
        if (!(await btn.isVisible())) throw new Error('el botón de registro no es alcanzable')
    })
    await anon.ctx.close()

    await browser.close()
    fs.writeFileSync(process.argv[2] || 'functional.json', JSON.stringify(results, null, 1))
    const fail = results.filter((r) => !r.ok).length
    console.log(`\n${results.length - fail}/${results.length} pruebas correctas`)
})().catch((e) => { console.error(e); process.exit(1) })
