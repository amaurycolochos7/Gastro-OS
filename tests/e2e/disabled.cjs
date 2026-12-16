// Empleado desactivado, en el navegador (solo app y base LOCALES): correo, teléfono, sesión abierta y reactivación.
// Google no se puede probar en local (no hay proveedor): usa la misma comprobación en /auth/callback.
const { chromium } = require('playwright-core')
const path = require('path')
const BASE = process.env.APP_URL || 'http://127.0.0.1:3200'
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(BASE)) throw new Error('Solo contra la app local')
const PHONE = '9610000077'
const MSG = /fue desactivado/
let fails = 0
const step = async (name, fn) => { try { await fn(); console.log('OK   ' + name) } catch (e) { fails++; console.log('FAIL ' + name + ' — ' + e.message.split('\n')[0]) } }

;(async () => {
    const { service } = await import('file://' + path.resolve(__dirname, '../db/helpers.mjs'))
    const browser = await chromium.launch({ channel: 'msedge', headless: true })
    const open = async () => { const page = await (await browser.newContext({ locale: 'es-MX' })).newPage(); page.setDefaultTimeout(15000); return page }
    const login = async (page, who, byPhone) => {
        await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
        if (byPhone) { await page.getByText('Teléfono', { exact: true }).first().click(); await page.fill('#login-phone', PHONE) }
        else { await page.getByText('Correo', { exact: true }).first().click(); await page.fill('#login-email', `${who}@demo.test`) }
        await page.fill('#login-password', 'Demo1234!')
        await page.click('button[type="submit"]')
    }
    const { data: list } = await service.auth.admin.listUsers({ perPage: 200 })
    const baja = list.users.find((u) => u.email === 'baja@demo.test')
    await service.auth.admin.updateUserById(baja.id, { phone: '52' + PHONE, phone_confirm: true, user_metadata: { ...baja.user_metadata, phone: PHONE } })
    await service.from('business_memberships').update({ status: 'active', disabled_reason: null }).eq('user_id', baja.id)

    const owner = await open()
    const staff = await open()
    const card = () => owner.locator('tr', { hasText: 'baja@demo.test' }).first()

    await step('entra con teléfono estando activo', async () => {
        await login(staff, 'baja', true)
        await staff.waitForURL(/\/dashboard/)
    })
    await step('el dueño lo desactiva desde Equipo', async () => {
        await login(owner, 'owner')
        await owner.waitForURL(/\/dashboard/)
        await owner.goto(BASE + '/dashboard/settings/team', { waitUntil: 'networkidle' })
        await card().getByRole('button', { name: 'Desactivar' }).click()
        await owner.locator('[role="alertdialog"], [role="dialog"]').last().getByRole('button', { name: 'Desactivar' }).click()
        await card().getByRole('button', { name: 'Reactivar' }).waitFor()
    })
    await step('la sesión abierta sale sola con el mensaje y borra lo guardado', async () => {
        await staff.waitForTimeout(16000)
        await staff.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
        await staff.waitForURL(/\/account\/disabled/)
        await staff.getByText(MSG).waitFor()
        await staff.waitForTimeout(1500)
        if (await staff.evaluate(() => localStorage.getItem('gos-session-backup'))) throw new Error('quedó copia de la sesión')
        await staff.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
        if (!/\/login/.test(staff.url())) throw new Error('siguió dentro: ' + staff.url())
    })
    for (const byPhone of [false, true]) {
        await step(`no entra con ${byPhone ? 'teléfono' : 'correo'} y ve el motivo (sin onboarding)`, async () => {
            const page = await open()
            await login(page, 'baja', byPhone)
            await page.getByText(MSG).waitFor()
            if (!/\/login/.test(page.url())) throw new Error(page.url())
        })
    }
    await step('reactivado desde Equipo vuelve a entrar', async () => {
        await card().getByRole('button', { name: 'Reactivar' }).click()
        await card().getByRole('button', { name: 'Desactivar' }).waitFor()
        const page = await open()
        await login(page, 'baja')
        await page.waitForURL(/\/dashboard/)
    })
    // Venta hecha sin internet por alguien a quien desactivan antes de reconectar: no se pierde.
    await step('venta sin internet de un desactivado: queda pendiente y la sube otra persona, una sola vez', async () => {
        const h = await import('file://' + path.resolve(__dirname, '../db/helpers.mjs'))
        const w = await h.world()
        await h.register(await h.as('baja'), w.A, w.mainA)
        const count = async () => (await service.from('orders').select('id').eq('business_id', w.A)).data.length
        const page = await open()
        await login(page, 'baja')
        await page.waitForURL(/\/dashboard/)
        await page.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
        await page.waitForTimeout(2500)
        const before = await count()
        await page.context().setOffline(true)
        await page.locator('.pos-product-grid').getByText('Horchata', { exact: true }).first().click()
        await page.locator('.pos-action-pay').click()
        await page.getByRole('button', { name: 'Exacto' }).click()
        await page.locator('button.pay-confirm').click()
        await page.waitForTimeout(1500)
        await owner.bringToFront()
        await card().getByRole('button', { name: 'Desactivar' }).click()
        await owner.locator('[role="alertdialog"], [role="dialog"]').last().getByRole('button', { name: 'Desactivar' }).click()
        await card().getByRole('button', { name: 'Reactivar' }).waitFor()
        await page.context().setOffline(false)
        await page.waitForTimeout(16000)
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
        await page.waitForURL(/\/account\/disabled/, { timeout: 30000 })
        await page.waitForTimeout(2000)
        if (await count() !== before) throw new Error('la subió una cuenta desactivada')
        const pending = await page.evaluate(() => new Promise((resolve, reject) => {
            const req = indexedDB.open('gastroos-offline')
            req.onerror = () => reject(new Error('sin base local'))
            req.onsuccess = () => { const n = req.result.transaction('outbox').objectStore('outbox').count(); n.onsuccess = () => resolve(n.result) }
        }))
        if (!pending) throw new Error('la venta pendiente se perdió')
        await login(page, 'cajero')
        await page.waitForURL(/\/dashboard/)
        await page.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' })
        for (let i = 0; i < 60 && await count() === before; i++) await page.waitForTimeout(500)
        await page.waitForTimeout(2500)
        if (await count() !== before + 1) throw new Error(`órdenes nuevas: ${await count() - before}`)
        const { data } = await service.from('orders').select('is_paid, total_snapshot, payments(id)').eq('business_id', w.A).order('created_at', { ascending: false }).limit(1)
        if (!data[0].is_paid || data[0].payments.length !== 1) throw new Error('cobro incompleto o duplicado: ' + JSON.stringify(data[0]))
        await service.from('business_memberships').update({ status: 'active', disabled_reason: null }).eq('user_id', baja.id)
    })
    await browser.close()
    process.exit(fails ? 1 : 0)
})()
