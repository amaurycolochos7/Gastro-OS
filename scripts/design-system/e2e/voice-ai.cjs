// Camino CON IA (SOLO local): la respuesta de /api/pos/voice/parse se simula con productos reales
// del menú local; se verifica que la revisión muestre lo que entendió la IA.
const { chromium } = require('playwright-core')
const { execSync } = require('child_process')
const q = (sql) => execSync(`docker exec -i gastro-local-db-1 psql -U postgres -d postgres -At -c "${sql}"`).toString().trim()
;(async () => {
  const biz = q("select id from businesses where name='Taquería La Esquina'")
  const pastor = q(`select id from products where business_id='${biz}' and name='Taco al pastor' and deleted_at is null limit 1`)
  const coca = q(`select id from products where business_id='${biz}' and name like 'Coca-Cola%' and deleted_at is null limit 1`)
  const b = await chromium.launch({ channel: 'msedge', headless: true })
  const ctx = await b.newContext({ viewport: { width: 1024, height: 704 }, locale: 'es-MX' })
  await ctx.addInitScript(() => { try { localStorage.setItem('gastro_update_print_v2', '99') } catch (e) {} })
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  let asked = ''
  await p.route('**/api/pos/voice/parse', async (route) => {
    asked = JSON.parse(route.request().postData() || '{}').text || ''
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ source: 'ai', draft: {
      items: [
        { productId: pastor, quantity: 2, notes: 'Sin cebolla', heard: 'dos sin cebolla', alternatives: [] },
        { productId: pastor, quantity: 3, notes: '', heard: 'tres al pastor', alternatives: [] },
        { productId: coca, quantity: 1, notes: '', heard: 'una coca', alternatives: [] },
      ],
      serviceType: 'delivery', customerName: 'Amaury Gordillo', table: '', phone: '9618720544',
      address: 'Calle Hidalgo 45, barrio San Pedro', reference: 'Frente a la tienda', payWith: 500, unrecognized: [],
    } }) })
  })
  await p.goto('http://localhost:3200/login', { waitUntil: 'networkidle' })
  await p.fill('input[type="email"]', 'owner@demo.test'); await p.fill('input[type="password"]', 'Demo1234!')
  await Promise.all([p.waitForURL((u) => !u.pathname.startsWith('/login')), p.click('button[type="submit"]')])
  await p.goto('http://localhost:3200/dashboard/pos', { waitUntil: 'networkidle' }); await p.waitForTimeout(800)
  await p.locator('.pos-voice-btn').click()
  await p.fill('#voice-text', 'cinco al pastor dos sin cebolla y una coca a domicilio')
  await p.getByRole('button', { name: 'Revisar pedido' }).click()
  await p.waitForSelector('.voice-review', { timeout: 10000 })
  const rows = await p.locator('.voice-item').count()
  const notes = await p.locator('.voice-item input[aria-label^="Notas"]').evaluateAll((els) => els.map((e) => e.value))
  const ok = asked.includes('cinco al pastor') && rows === 3 && notes[0] === 'Sin cebolla'
    && (await p.inputValue('#voice-name')) === 'Amaury Gordillo' && (await p.inputValue('#voice-address')).includes('San Pedro')
    && (await p.inputValue('#voice-pay')) === '500' && !errs.length
  await p.screenshot({ path: 'C:/tmp/gastro-shots/voz-ia-revision__1024.png' })
  console.log((ok ? 'OK  ' : 'FAIL') + ` IA → revisión: ${rows} líneas · notas ${JSON.stringify(notes)}`, errs.join('|'))
  await b.close()
})()
