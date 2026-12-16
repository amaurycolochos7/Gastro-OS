// Utilidades de los recorridos del food truck (solo contra la app local; toda petición externa se bloquea).
/* eslint-disable @typescript-eslint/no-require-imports -- playwright-core se resuelve con NODE_PATH, solo en pruebas */
const { chromium } = require('playwright-core')

const BASE = process.env.APP_URL || 'http://127.0.0.1:3200'
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(BASE)) throw new Error('Solo contra la app local')
const LOCAL = /^(https?|wss?):\/\/(127\.0\.0\.1|localhost)(:\d+)?\//

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const launch = () => chromium.launch({ channel: 'msedge', headless: true })

/** Contexto sin salida a internet, con sesión iniciada y, por omisión, en modo Food truck. */
async function session(browser, { who = 'cajero', viewport = { width: 1024, height: 768 }, truck = true } = {}) {
    const ctx = await browser.newContext({ viewport, hasTouch: viewport.width <= 1280, locale: 'es-MX', timezoneId: 'America/Mexico_City' })
    await ctx.route('**/*', (route) => (LOCAL.test(route.request().url()) || /^(data|blob):/.test(route.request().url()) ? route.continue() : route.abort()))
    const page = await ctx.newPage()
    page.setDefaultTimeout(10000)
    page.errors = []
    page.on('pageerror', (e) => page.errors.push(e.message))
    await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
    await page.fill('input[type="email"]', `${who}@demo.test`)
    await page.fill('input[type="password"]', 'Demo1234!')
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30000 }), page.click('button[type="submit"]')])
    if (truck) {
        await page.goto(BASE + '/dashboard/truck', { waitUntil: 'networkidle' })
        const on = page.getByRole('button', { name: 'Usar este modo' })
        const bar = page.locator('.tk')
        await on.or(bar).first().waitFor()
        if (await on.count()) await on.click()
        await bar.first().waitFor()
    }
    return { ctx, page }
}

module.exports = { BASE, sleep, launch, session }
