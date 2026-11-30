// iPad con iOS 12 SIMULADO (sin MediaRecorder ni reconocimiento de voz; solo micrófono + Web Audio):
// el dictado debe grabar con Web Audio, armar un WAV y mandarlo al servidor. SOLO local.
// Además guarda el WAV generado para probarlo contra el Whisper real.
const { chromium } = require('playwright-core')
const fs = require('fs')
const [WAV_IN, WAV_OUT] = process.argv.slice(2)
;(async () => {
  const b = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV_IN}`, '--autoplay-policy=no-user-gesture-required'] })
  for (const [w, h] of [[1024, 704], [768, 954]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: true, locale: 'es-MX', permissions: ['microphone'] })
    await ctx.addInitScript(() => {
      try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {}
      try { delete window.MediaRecorder; window.MediaRecorder = undefined } catch (e) {}
      try { delete window.webkitSpeechRecognition; delete window.SpeechRecognition } catch (e) {}
    })
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
    let body = null, ctype = ''
    await p.route('**/api/pos/voice', async (route) => {
      body = route.request().postDataBuffer(); ctype = route.request().headers()['content-type'] || ''
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'dos tacos al pastor y una horchata para llevar a nombre de Ana' }) })
    })
    await p.goto('http://localhost:3200/login', { waitUntil: 'networkidle' })
    await p.fill('input[type="email"]', 'owner@demo.test'); await p.fill('input[type="password"]', 'Demo1234!')
    await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login')), p.click('button[type="submit"]')])
    await p.goto('http://localhost:3200/dashboard/pos', { waitUntil: 'networkidle' }); await p.waitForTimeout(800)
    await p.locator(w <= 768 ? '.pos-voice-catalog' : '.pos-voice-btn').click()
    const blocked = await p.locator('text=no puede grabar').count()
    await p.locator('.voice-mic').click()
    await p.waitForTimeout(6000)
    const status = (await p.locator('.voice-status').textContent()) || ''
    await p.locator('.voice-mic').click()
    await p.waitForSelector('.voice-review', { timeout: 15000 }).catch(() => {})
    const items = await p.locator('.voice-item').count()
    // Extraer el WAV del multipart
    let wavBytes = 0
    if (body) {
      const i = body.indexOf(Buffer.from('RIFF'))
      const boundary = '--' + ctype.split('boundary=')[1]
      const end = body.indexOf(Buffer.from('\r\n' + boundary), i)
      const wav = body.slice(i, end > 0 ? end : body.length)
      wavBytes = wav.length
      if (WAV_OUT && w === 1024) fs.writeFileSync(WAV_OUT, wav)
    }
    const ok = blocked === 0 && /Grabando/.test(status) && wavBytes > 100000 && /audio\/wav|dictado\.wav/.test(body ? body.toString('latin1', 0, 400) : '') && items === 2 && !errs.length
    console.log((ok ? 'OK  ' : 'FAIL') + ` ${w}x${h} iPad iOS 12 simulado → WAV ${wavBytes} bytes · "${status.trim()}" · ${items} líneas`, errs.join('|'))
    await ctx.close()
  }
  await b.close()
})()
