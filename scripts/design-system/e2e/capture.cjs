// Capturas + chequeos (errores de consola, desbordamiento horizontal) por cuenta y ruta.
// Uso: node capture.cjs <dirSalida> <viewports coma: 1366x768,1024x768> [filtroRuta]
// Solo contra el entorno LOCAL (http://localhost:3200 + Supabase local con datos ficticios).
const { chromium } = require('playwright-core')
const fs = require('fs'), path = require('path')
const BASE = 'http://localhost:3200'
const out = process.argv[2]
const viewports = (process.argv[3] || '1366x768').split(',').map(v => v.split('x').map(Number))
const filter = process.argv[4] || ''
const PASS = 'Demo1234!'

const plan = [
  { account: null, routes: ['/login', '/register', '/register/verify', '/forgot-password', '/terms'] },
  { account: 'owner@demo.test', routes: ['/dashboard', '/dashboard/pos', '/dashboard/orders', '/dashboard/analytics', '/dashboard/cash', '/dashboard/menu', '/dashboard/menu/recipes', '/dashboard/inventory', '/dashboard/reports', '/dashboard/audit', '/dashboard/settings/team', '/dashboard/settings/whatsapp', '/dashboard/settings/printing', '/dashboard/settings/business', '/dashboard/settings/plan', '/dashboard/kitchen', '/reset-password', '/no-existe'] },
  { account: 'cajero@demo.test', routes: ['/dashboard', '/dashboard/pos', '/dashboard/menu'] },
  { account: 'cocina@demo.test', routes: ['/dashboard/kitchen'] },
  { account: 'inventario@demo.test', routes: ['/dashboard/inventory'] },
  { account: 'mostrador@demo.test', routes: ['/dashboard/pos'] },
  { account: 'plataforma@demo.test', routes: ['/admin/businesses'] },
  { account: 'suspendido@demo.test', routes: ['/dashboard'] },
  { account: 'vencido@demo.test', routes: ['/dashboard'] },
  { account: 'eliminado@demo.test', routes: ['/dashboard'] },
  { account: 'sinterminos@demo.test', routes: ['/dashboard'] },
  { account: 'nuevo@demo.test', routes: ['/dashboard'] },
]

const slug = (s) => s.replace(/^\//, '').replace(/[\/?=&]+/g, '-') || 'root'

;(async () => {
  fs.mkdirSync(out, { recursive: true })
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const report = []
  for (const group of plan) {
    for (const [w, h] of viewports) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w <= 1180, isMobile: w <= 768, deviceScaleFactor: 1, locale: 'es-MX' })
      await ctx.addInitScript(() => { try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {} })
      const page = await ctx.newPage()
      const errors = []
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)) })
      page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 200)))
      if (group.account) {
        await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
        await page.fill('input[type="email"]', group.account)
        await page.fill('input[type="password"]', PASS)
        await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }).catch(() => {}), page.click('button[type="submit"]')])
        await page.waitForLoadState('networkidle').catch(() => {})
      }
      for (const route of group.routes) {
        if (filter && !route.includes(filter)) continue
        errors.length = 0
        let status = null
        try {
          const resp = await page.goto(BASE + route, { waitUntil: 'networkidle', timeout: 30000 })
          status = resp && resp.status()
        } catch (e) { errors.push('goto: ' + e.message.slice(0, 120)) }
        await page.waitForTimeout(900)
        const m = await page.evaluate(() => ({
          url: location.pathname,
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          title: (document.querySelector('h1') || document.querySelector('h2') || {}).textContent || '',
        })).catch(() => ({}))
        const name = `${group.account ? group.account.split('@')[0] : 'publico'}__${slug(route)}__${w}x${h}.png`
        await page.screenshot({ path: path.join(out, name), fullPage: false }).catch(() => {})
        report.push({ account: group.account, route, finalUrl: m.url, viewport: `${w}x${h}`, status, overflowX: m.scrollW > m.innerW + 1, scrollW: m.scrollW, title: (m.title || '').trim().slice(0, 60), errors: [...errors], file: name })
        process.stdout.write('.')
      }
      await ctx.close()
    }
  }
  await browser.close()
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1))
  const bad = report.filter(r => r.overflowX || r.errors.length)
  console.log(`\n${report.length} capturas · con desbordamiento: ${report.filter(r => r.overflowX).length} · con errores: ${report.filter(r => r.errors.length).length}`)
  for (const r of bad.slice(0, 40)) console.log(` - ${r.viewport} ${r.account || 'público'} ${r.route} → ${r.finalUrl}${r.overflowX ? ` [overflow ${r.scrollW}]` : ''} ${r.errors.slice(0, 2).join(' | ')}`)
})().catch(e => { console.error(e); process.exit(1) })
