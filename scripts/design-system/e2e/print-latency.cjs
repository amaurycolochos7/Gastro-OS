// Latencia real de impresión en LOCAL: agente (modo archivo) ↔ app local con espera larga.
// Mide desde "Imprimir prueba" en el panel hasta que el ticket llega a la computadora.
const { chromium } = require('playwright-core')
const { spawn } = require('child_process')
const fs = require('fs'), path = require('path'), os = require('os')
const AGENT = 'C:/Users/Amaury/.gemini/antigravity/scratch/Gastro-OS-redesign/services/print-agent'
const DIR = path.join(os.tmpdir(), 'gastro-agent-latency')

;(async () => {
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(path.join(DIR, 'salida'), { recursive: true })
  const b = await chromium.launch({ channel: 'msedge', headless: true })
  const p = await (await b.newContext()).newPage()
  await p.goto('http://localhost:3200/login', { waitUntil: 'networkidle' })
  await p.fill('input[type="email"]', 'owner@demo.test'); await p.fill('input[type="password"]', 'Demo1234!')
  await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login')), p.click('button[type="submit"]')])
  const { key } = await p.evaluate(() => fetch('/api/print/agent-key', { method: 'POST' }).then((r) => r.json()))
  fs.writeFileSync(path.join(DIR, 'config.json'), JSON.stringify({ apiUrl: 'http://localhost:3200', key, mode: 'file', outputDir: path.join(DIR, 'salida'), pollMs: 3000 }))
  const agent = spawn(process.execPath, [path.join(AGENT, 'agent.js'), '--config', path.join(DIR, 'config.json')], { cwd: DIR, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''; agent.stdout.on('data', (d) => (log += d)); agent.stderr.on('data', (d) => (log += d))
  await new Promise((r) => setTimeout(r, 2500))

  const files = () => fs.readdirSync(path.join(DIR, 'salida')).length
  const times = []
  // Pausas variadas para caer en distintos momentos de la espera larga (incluido justo cuando vence).
  for (const pause of [0, 4000, 9000, 12500, 13300, 15000, 7000]) {
    await new Promise((r) => setTimeout(r, pause))
    const before = files()
    const t0 = Date.now()
    await p.evaluate(() => fetch('/api/print/test', { method: 'POST' }))
    while (files() === before && Date.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 20))
    times.push(Date.now() - t0)
    console.log(`ticket tras pausa de ${pause / 1000}s → ${Date.now() - t0} ms`)
  }
  times.sort((a, c) => a - c)
  console.log(`mediana ${times[Math.floor(times.length / 2)]} ms · máximo ${times[times.length - 1]} ms`)
  agent.kill()
  await b.close()
  if (/ERROR/.test(log)) console.log('LOG:', log.slice(-600))
})()
