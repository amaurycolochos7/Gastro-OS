// Graba 8 s con MediaRecorder (micrófono simulado) y guarda el archivo tal como lo mandaría el navegador.
const { chromium } = require('playwright-core')
const fs = require('fs')
const [WAV, OUT] = process.argv.slice(2)
;(async () => {
  const b = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`] })
  const ctx = await b.newContext({ permissions: ['microphone'] })
  const p = await ctx.newPage()
  await p.goto('http://localhost:3200/login')
  const b64 = await p.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 })
    const chunks = []
    rec.ondataavailable = (e) => chunks.push(e.data)
    const done = new Promise((r) => (rec.onstop = r))
    rec.start(1000); await new Promise((r) => setTimeout(r, 8000)); rec.stop(); await done
    const buf = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer()
    let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i])
    return btoa(s)
  })
  fs.writeFileSync(OUT, Buffer.from(b64, 'base64'))
  console.log('grabado', fs.statSync(OUT).size, 'bytes')
  await b.close()
})()
