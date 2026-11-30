// Dictado con GRABACIÓN (SOLO local): micrófono simulado con un audio real, permiso concedido.
// La transcripción del servidor se simula (en local no hay Whisper); se verifica que el navegador
// grabe, mande el audio a /api/pos/voice y llegue a la revisión con el pedido armado.
const { chromium } = require('playwright-core')
const WAV = process.argv[2]
;(async () => {
  const b = await chromium.launch({
    channel: 'msedge', headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`],
  })
  for (const [w, h, mobile] of [[1024, 704, false], [390, 844, true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: true, locale: 'es-MX', permissions: ['microphone'] })
    await ctx.addInitScript(() => {
      try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {}
      // Como Edge en Android: sin reconocimiento de voz integrado → debe grabar
      try { delete window.webkitSpeechRecognition; delete window.SpeechRecognition } catch (e) {}
    })
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
    let uploaded = 0, type = ''
    await p.route('**/api/pos/voice', async (route) => {
      const req = route.request(); uploaded = (req.postDataBuffer() || Buffer.alloc(0)).length
      type = (req.headers()['content-type'] || '').split(';')[0]
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'van a ser dos tacos al pastor, uno sin cebolla, a domicilio en la calle Juárez 45, por la tienda. Va a pagar con 500. El número es 961-555-0144.' }) })
    })
    await p.goto('http://localhost:3200/login', { waitUntil: 'networkidle' })
    await p.fill('input[type="email"]', 'owner@demo.test'); await p.fill('input[type="password"]', 'Demo1234!')
    await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login')), p.click('button[type="submit"]')])
    await p.goto('http://localhost:3200/dashboard/pos', { waitUntil: 'networkidle' }); await p.waitForTimeout(800)
    await p.locator(mobile ? '.pos-voice-catalog' : '.pos-voice-btn').click()
    const noSupportMsg = await p.locator('text=no puede grabar').count()
    await p.locator('.voice-mic').click()
    await p.waitForTimeout(3500)
    const status = await p.locator('.voice-status').textContent()
    await p.screenshot({ path: `C:/tmp/gastro-shots/voz-grabando__${w}.png` })
    await p.locator('.voice-mic').click()
    await p.waitForSelector('.voice-review', { timeout: 15000 }).catch(() => {})
    const items = await p.locator('.voice-item').count()
    await p.screenshot({ path: `C:/tmp/gastro-shots/voz-grabado-revision__${w}.png` })
    const ok = noSupportMsg === 0 && /Grabando/.test(status || '') && uploaded > 2000 && type === 'multipart/form-data' && items === 2 && errs.length === 0
    console.log((ok ? 'OK  ' : 'FAIL') + ` ${w}x${h} grabar → servidor → revisión · estado "${(status || '').trim()}" · audio ${uploaded} bytes · ${items} líneas`, errs.join('|'))
    await ctx.close()
  }
  await b.close()
})()
