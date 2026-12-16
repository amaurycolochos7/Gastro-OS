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
    await browser.close()
    process.exit(fails ? 1 : 0)
})()
