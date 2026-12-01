// Prueba real del prompt de interpretación (mismo prompt y esquema que /api/pos/voice/parse).
// La clave llega por variable de entorno en el servidor; no se imprime.
const MENU = [
  ['Hamburguesa', 'Grande', 90], ['Hamburguesa', 'Sencilla', 70], ['Hamburguesa', 'Doble', 120],
  ['Frappe', 'Crisscot', 55], ['Frappe', 'Gansito', 65], ['Frappe', 'Oreo', 65],
  ['Papas', 'A la Francesa', 55], ['Papas', 'Gajo', 60], ['Bebidas', 'Coca-Cola 600 ml', 30],
]
const SYSTEM = process.env.SYSTEM_PROMPT
const CASES = [
  'Cinco hamburguesas grandes de Mauri Gordillo Macán el número es 961 877 2054 una va a ser con todo otra va a ser sin picante y sin cebolla y las otras tres sin piña es a domicilio en la calle Hidalgo 45 barrio San Pedro frente a la tienda paga con quinientos',
  'oye ponme tres grandes y dos crisco no mejor tres crisco y unas papas a la francesa es para llevar a nombre de Laura su número nueve seis uno ocho siete dos cero cinco cuatro cuatro',
  'mesa cuatro dos dobles una sin cebolla y una coca',
]
const codes = MENU.map((_, i) => `P${i + 1}`)
const lines = MENU.map(([c, n, p], i) => `P${i + 1} | ${c} | ${n} | $${p.toFixed(2)}`)
const schema = {
  type: 'object', additionalProperties: false,
  required: ['items', 'service_type', 'customer_name', 'table', 'phone', 'address', 'reference', 'pay_with', 'unrecognized'],
  properties: {
    items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['product_id', 'options', 'quantity', 'notes', 'heard'],
      properties: { product_id: { type: 'string', enum: [...codes, ''] }, options: { type: 'array', items: { type: 'string', enum: codes } }, quantity: { type: 'integer' }, notes: { type: 'string' }, heard: { type: 'string' } } } },
    service_type: { type: 'string', enum: ['dine_in', 'takeaway', 'delivery', 'unknown'] },
    customer_name: { type: 'string' }, table: { type: 'string' }, phone: { type: 'string' }, address: { type: 'string' }, reference: { type: 'string' },
    pay_with: { type: 'number' }, unrecognized: { type: 'array', items: { type: 'string' } },
  },
}
;(async () => {
  for (const model of (process.env.MODELS || 'gpt-4o-mini').split(',')) {
    for (const text of CASES) {
      const t = Date.now()
      const body = { model, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `MENÚ (código | categoría | producto | precio):\n${lines.join('\n')}\n\nTRANSCRIPCIÓN:\n${text}` }],
        response_format: { type: 'json_schema', json_schema: { name: 'pedido', strict: true, schema } } }
      if (!/^gpt-5/.test(model)) body.temperature = 0
      const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json()
      if (!r.ok) { console.log(model, 'ERROR', r.status, JSON.stringify(j.error && j.error.message)); continue }
      const o = JSON.parse(j.choices[0].message.content)
      const items = o.items.map((i) => `${i.quantity}× ${i.product_id ? MENU[Number(i.product_id.slice(1)) - 1].slice(0, 2).join(' ') : '¿' + i.options.join('/') + '?'}${i.notes ? ' [' + i.notes + ']' : ''}`)
      console.log(`\n[${model}] ${Date.now() - t} ms · tokens ${j.usage.prompt_tokens}+${j.usage.completion_tokens}`)
      console.log('  ', items.join(' · '))
      console.log('   servicio:', o.service_type, '· nombre:', o.customer_name || '—', '· mesa:', o.table || '—', '· tel:', o.phone || '—', '· dir:', o.address || '—', '· ref:', o.reference || '—', '· paga:', o.pay_with, o.unrecognized.length ? '· no reconocido: ' + o.unrecognized.join(', ') : '')
    }
  }
})()
