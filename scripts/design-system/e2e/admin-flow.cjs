// Prueba del admin de negocios (SOLO entorno local con datos ficticios).
const { chromium } = require('playwright-core')
const BASE = 'http://localhost:3200'
const out = 'C:/tmp/gastro-shots/admin'
const results = []
const ok = (id, name, pass, detail = '') => { results.push({ id, name, pass, detail }); console.log((pass ? 'OK  ' : 'FAIL') + ' ' + id + ' ' + name + ' ' + detail) }

;(async () => {
  require('fs').mkdirSync(out, { recursive: true })
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  for (const [w, h] of [[1366, 768], [1024, 704], [768, 954], [390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w <= 1180, isMobile: w <= 768, locale: 'es-MX' })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e.message)))
    await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
    await page.fill('input[type="email"]', 'plataforma@demo.test')
    await page.fill('input[type="password"]', 'Demo1234!')
    await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }), page.click('button[type="submit"]')])
    await page.goto(BASE + '/admin/businesses', { waitUntil: 'networkidle' })
    await page.waitForTimeout(800)
    const vp = `${w}x${h}`
    await page.screenshot({ path: `${out}/lista__${vp}.png` })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    ok('A1', `lista sin desbordamiento ${vp}`, !overflow)

    // Búsqueda
    await page.fill('input[type="search"]', 'vencido')
    await page.waitForTimeout(300)
    const visibleRows = await page.evaluate(() => {
      const mobile = getComputedStyle(document.querySelector('.ui-rlist')).display !== 'none'
      return mobile ? document.querySelectorAll('.ui-rlist .adm-card').length : document.querySelectorAll('.ui-table tbody tr').length
    })
    ok('A2', `búsqueda filtra ${vp}`, visibleRows === 1, `${visibleRows} fila(s)`)
    await page.fill('input[type="search"]', '')
    await page.waitForTimeout(300)

    // Abrir detalle del primer negocio
    const mobile = w <= 768
    if (mobile) await page.locator('.ui-rlist .adm-card').first().click()
    else await page.locator('.ui-table tbody tr').first().click()
    await page.waitForSelector('.ui-drawer', { timeout: 8000 })
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${out}/detalle__${vp}.png` })
    ok('A3', `detalle abre ${vp}`, await page.locator('.ui-drawer').isVisible())

    // Pestañas
    for (const tab of ['Límites', 'Actividad', 'Operación', 'Acciones']) {
      await page.locator('.ui-drawer [role="tab"]', { hasText: tab }).click()
      await page.waitForTimeout(250)
    }
    await page.screenshot({ path: `${out}/acciones__${vp}.png` })
    const hasDelete = await page.locator('.ui-drawer button', { hasText: /Eliminar negocio|Restaurar negocio/ }).count()
    ok('A4', `pestañas y acciones ${vp}`, hasDelete > 0)

    // Abrir confirmación de eliminar y cancelar (no se elimina nada)
    const del = page.locator('.ui-drawer button', { hasText: 'Eliminar negocio' })
    if (await del.count()) {
      await del.click()
      await page.waitForSelector('[role="dialog"] >> text=Eliminar definitivamente')
      await page.waitForTimeout(300)
      await page.screenshot({ path: `${out}/eliminar__${vp}.png` })
      const disabled = await page.locator('button', { hasText: 'Eliminar definitivamente' }).isDisabled()
      ok('A5', `eliminar exige motivo y nombre ${vp}`, disabled)
      await page.locator('[role="dialog"] button', { hasText: 'Cancelar' }).click()
      await page.waitForTimeout(300)
    }
    // Esc cierra el panel
    await page.keyboard.press('Escape')
    await page.waitForTimeout(400)
    ok('A6', `Esc cierra el detalle ${vp}`, (await page.locator('.ui-drawer').count()) === 0)
    ok('A7', `sin errores de página ${vp}`, errors.length === 0, errors.join(' | '))
    await ctx.close()
  }

  // Acción real en local: extender trial del negocio "Sin Términos" y deshacer no aplica; se verifica el aviso.
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es-MX' })
  const page = await ctx.newPage()
  await page.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', 'plataforma@demo.test')
  await page.fill('input[type="password"]', 'Demo1234!')
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }), page.click('button[type="submit"]')])
  await page.goto(BASE + '/admin/businesses', { waitUntil: 'networkidle' })
  await page.fill('input[type="search"]', 'Sin Términos')
  await page.waitForTimeout(300)
  await page.locator('.ui-table tbody tr').first().click()
  await page.waitForSelector('.ui-drawer')
  await page.waitForTimeout(800)
  await page.locator('.ui-drawer [role="tab"]', { hasText: 'Acciones' }).click()
  await page.locator('.ui-drawer button', { hasText: '+3 días' }).click()
  const confirm = page.locator('[role="dialog"] button', { hasText: 'Sí, extender 3 días' })
  const disabledBefore = await confirm.isDisabled()
  await page.fill('#adm-note', 'Prueba local de QA')
  await confirm.click()
  const toast = await page.waitForSelector('.ui-toast', { timeout: 8000 }).then((t) => t.textContent()).catch(() => '')
  await page.waitForTimeout(800)
  await page.locator('.ui-drawer [role="tab"]', { hasText: 'Suscripción' }).click()
  await page.waitForTimeout(400)
  const hist = await page.locator('.adm-timeline').textContent().catch(() => '')
  await page.screenshot({ path: `${out}/tras-extender__1366x768.png` })
  ok('A8', 'extender trial: nota obligatoria, aviso y queda en el historial', disabledBefore && !!toast && /Trial extendido/.test(hist || ''), `aviso: ${(toast || '').trim().slice(0, 80)}`)
  await ctx.close()
  await browser.close()
  const failed = results.filter((r) => !r.pass).length
  console.log(`\n${results.length - failed}/${results.length} comprobaciones correctas`)
})()
