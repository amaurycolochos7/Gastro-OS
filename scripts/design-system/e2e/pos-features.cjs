// Prueba local (datos ficticios): dictado por voz (texto), direcciones, "paga con", menú de WhatsApp,
// tarjeta en iPad y ticket con categoría abreviada. NO toca producción.
const { chromium } = require('playwright-core')
const BASE = 'http://localhost:3200'
const ok = (n, c, d = '') => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + n + (d ? ' · ' + d : '')); return c }
const login = async (p) => {
  await p.goto(BASE + '/login', { waitUntil: 'networkidle' })
  await p.fill('input[type="email"]', 'owner@demo.test'); await p.fill('input[type="password"]', 'Demo1234!')
  await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login')), p.click('button[type="submit"]')])
}

;(async () => {
  const b = await chromium.launch({ channel: 'msedge', headless: true })

  // ── 1. Dictado (escrito en el cuadro, como con el micrófono del teclado) en escritorio ──
  {
    const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es-MX' })
    await ctx.addInitScript(() => { try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {} ; window.print = () => {} })
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
    await login(p)
    await p.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' }); await p.waitForTimeout(800)
    await p.locator('.pos-voice-btn').click()
    await p.waitForSelector('#voice-text')
    await p.fill('#voice-text', 'van a ser 3 tacos al pastor, uno sin cebolla, y dos cocas, para la casa de Joaquín está en el barrio El Pozo por donde vive Chalo más abajo, va a pagar con uno de 500, el número es 961 555 0144')
    await p.getByRole('button', { name: 'Revisar pedido' }).click()
    await p.waitForTimeout(400)
    await p.screenshot({ path: 'C:/tmp/gastro-shots/voz-revision__1366.png' })
    const rows = await p.locator('.voice-item').count()
    const sel = await p.locator('.voice-item select').evaluateAll((els) => els.map((e) => e.options[e.selectedIndex] && e.options[e.selectedIndex].text))
    ok('voz: productos reconocidos', rows === 3 && sel.filter((t) => /Taco al pastor/.test(t)).length === 2 && sel.some((t) => /Coca-Cola/.test(t)), JSON.stringify(sel))
    const serv = await p.locator('.voice-review [role="radio"][aria-checked="true"]').textContent()
    ok('voz: a domicilio', /Domicilio/.test(serv || ''), serv)
    ok('voz: dirección y referencia', /Joaqu/.test(await p.inputValue('#voice-address')) && /Chalo/.test(await p.inputValue('#voice-ref')))
    ok('voz: paga con 500 y teléfono', (await p.inputValue('#voice-pay')) === '500' && /9615550144|961 555 0144/.test(await p.inputValue('#voice-phone')))
    await p.getByRole('button', { name: /Pasar a la orden/ }).click()
    await p.waitForTimeout(500)
    const lines = await p.locator('.pos-order-items').textContent()
    ok('voz: la orden se llenó', /Taco al pastor/.test(lines) && /Coca-Cola/.test(lines) && /sin cebolla/i.test(lines))
    ok('voz: datos de entrega en la orden', (await p.inputValue('#pos-pay-with')) === '500')
    await p.screenshot({ path: 'C:/tmp/gastro-shots/voz-orden__1366.png' })
    // Enviar
    await p.locator('.pos-order-panel button', { hasText: /Enviar a cocina|Guardar cuenta/ }).click()
    await p.waitForTimeout(1500)
    const side = await p.locator('.pos-open-sidebar').textContent()
    ok('voz: orden enviada y en Abiertas', /Joaqu|Barrio|Pozo/i.test(side) || /961 555 0144/.test(side))
    ok('voz: sin errores', errs.length === 0, errs.join('|'))
    await ctx.close()
  }

  // ── 2. Direcciones guardadas: 2 + "Ver todas"; "paga con" solo a domicilio ──
  {
    const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, locale: 'es-MX' })
    await ctx.addInitScript(() => { try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {} ; window.print = () => {} })
    const p = await ctx.newPage()
    await login(p)
    await p.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' }); await p.waitForTimeout(800)
    await p.locator('.pos-order-panel button', { hasText: 'Llevar' }).first().click()
    await p.waitForTimeout(200)
    ok('llevar: sin "paga con"', (await p.locator('#pos-pay-with').count()) === 0)
    await p.locator('.pos-order-panel button', { hasText: 'Domicilio' }).first().click()
    await p.waitForTimeout(200)
    ok('domicilio: con "paga con"', (await p.locator('#pos-pay-with').count()) === 1)
    const name = p.locator('.pos-order-panel input[placeholder^="Mesa"]')
    await name.click(); await name.fill('Cliente QA')
    await p.waitForTimeout(1200)
    await p.locator('text=Cliente QA Voz').first().click()
    await p.waitForTimeout(400)
    const choices = await p.locator('.pos-addr-choices .pos-addr-choice').allTextContents()
    ok('direcciones: 2 visibles + Ver todas + Otra', choices.length === 4 && /Ver todas sus direcciones \(4\)/.test(choices.join('|')), JSON.stringify(choices))
    await p.locator('.pos-addr-more').click()
    await p.waitForTimeout(300)
    const all = await p.locator('.pos-addr-list .pos-addr-choice').count()
    ok('direcciones: lista completa en ventana', all === 4)
    await p.screenshot({ path: 'C:/tmp/gastro-shots/direcciones-todas__1366.png' })
    await p.locator('.pos-addr-list .pos-addr-choice', { hasText: 'Calle Cuatro 40' }).click()
    await p.waitForTimeout(300)
    const after = await p.locator('.pos-addr-choices .pos-addr-choice.active').textContent()
    ok('direcciones: la elegida queda marcada', /Calle Cuatro 40/.test(after || ''), after)
    await ctx.close()
  }

  // ── 3. iPad: tarjeta de cuenta (Retomar completo) y menú de WhatsApp ──
  {
    const ctx = await b.newContext({ viewport: { width: 1024, height: 704 }, hasTouch: true, locale: 'es-MX' })
    await ctx.addInitScript(() => { try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {} ; window.print = () => {} })
    const p = await ctx.newPage()
    await login(p)
    await p.goto(BASE + '/dashboard/pos', { waitUntil: 'networkidle' }); await p.waitForTimeout(1200)
    const trunc = await p.evaluate(() => [...document.querySelectorAll('.pos-card-action-retomar span')].map((s) => s.scrollWidth > s.clientWidth + 1))
    ok('iPad: "Retomar" completo en todas las tarjetas', trunc.length > 0 && trunc.every((t) => !t), `${trunc.length} tarjetas`)
    await p.screenshot({ path: 'C:/tmp/gastro-shots/tarjeta-ipad__1024.png' })
    const card = p.locator('.pos-sidebar-card', { hasText: '961 555 0144' }).first()
    const wa = card.locator('.pos-card-action-wa')
    if (await wa.count()) {
      await wa.click()
      await p.waitForTimeout(300)
      const opts = await p.locator('.pos-wa-option strong').allTextContents()
      ok('WhatsApp: menú con resumen y "con cuánto paga"', opts.length === 2 && /resumen/i.test(opts[0]) && /cuánto paga/.test(opts[1]), JSON.stringify(opts))
      await p.screenshot({ path: 'C:/tmp/gastro-shots/wa-menu__1024.png' })
      await p.locator('.pos-wa-option', { hasText: 'cuánto paga' }).click()
      const toast = await p.waitForSelector('.ui-toast', { timeout: 15000 }).then((t) => t.textContent()).catch(() => '')
      ok('WhatsApp: responde (local sin bot → aviso claro)', /desconectado|No se pudo|preguntó/i.test(toast || ''), (toast || '').trim())
    } else ok('WhatsApp: botón visible en la cuenta con teléfono', false)
    // Ticket del navegador con categoría abreviada
    await card.locator('.pos-card-action-btn[aria-label^="Imprimir"], .pos-card-action-btn[aria-label^="Reimprimir"]').first().click()
    await p.waitForTimeout(1500)
    const ticket = await p.evaluate(() => (document.getElementById('ticket-root') || {}).textContent || '')
    ok('ticket: productos y entrega', /Taco al pastor/.test(ticket) && /Entregar en/.test(ticket), ticket.replace(/\s+/g, ' ').slice(0, 160))
    await ctx.close()
  }
  await b.close()
})()
