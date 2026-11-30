// Dictado en teléfono (SOLO local): botón en Productos → revisión → orden.
const { chromium } = require('playwright-core')
;(async () => {
  const b = await chromium.launch({ channel: 'msedge', headless: true })
  for (const [w, h] of [[390, 844], [360, 740], [768, 954]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 768, hasTouch: true, deviceScaleFactor: 2, locale: 'es-MX' })
    await ctx.addInitScript(() => { try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {} })
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
    await p.goto('http://localhost:3200/login', { waitUntil: 'networkidle' })
    await p.fill('input[type="email"]', 'owner@demo.test'); await p.fill('input[type="password"]', 'Demo1234!')
    await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login')), p.click('button[type="submit"]')])
    await p.goto('http://localhost:3200/dashboard/pos', { waitUntil: 'networkidle' }); await p.waitForTimeout(800)
    await p.screenshot({ path: `C:/tmp/gastro-shots/voz-m-0__${w}.png` })
    await p.locator('.pos-voice-catalog').click()
    await p.fill('#voice-text', 'dos tacos de bistec y una horchata para llevar a nombre de Ana')
    await p.getByRole('button', { name: 'Revisar pedido' }).click(); await p.waitForTimeout(400)
    await p.screenshot({ path: `C:/tmp/gastro-shots/voz-m-1__${w}.png` })
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    await p.getByRole('button', { name: /Pasar a la orden/ }).click(); await p.waitForTimeout(500)
    const inOrder = await p.evaluate(() => { const e = document.querySelector('.pos-order-panel'); return !!e && getComputedStyle(e).display !== 'none' })
    const txt = await p.locator('.pos-order-items').textContent()
    await p.screenshot({ path: `C:/tmp/gastro-shots/voz-m-2__${w}.png` })
    const good = inOrder && /Taco de bistec/.test(txt) && /Horchata/.test(txt) && (await p.inputValue('.pos-order-panel input[placeholder^="Mesa"]')) === 'Ana'
    console.log((good && !overflow && !errs.length ? 'OK  ' : 'FAIL') + ` ${w}x${h} dictado en teléfono → orden`, overflow ? 'overflow' : '', errs.join('|'))
    await ctx.close()
  }
  await b.close()
})()
