import { parseVoiceOrder } from 'file:///C:/Users/Amaury/.gemini/antigravity/scratch/Gastro-OS-redesign/src/lib/pos/voice-order.ts'

const menu = [
  { id: 'h-grande', name: 'Grande', price: 90, categoryName: 'Hamburguesa' },
  { id: 'h-sencilla', name: 'Sencilla', price: 70, categoryName: 'Hamburguesa' },
  { id: 'h-doble', name: 'Doble', price: 110, categoryName: 'Hamburguesa' },
  { id: 'p-francesa', name: 'A la francesa', price: 40, categoryName: 'Papas' },
  { id: 'p-gajo', name: 'Gajo', price: 45, categoryName: 'Papas' },
  { id: 'f-gansito', name: 'Gansito', price: 65, categoryName: 'Frappe' },
  { id: 'f-oreo', name: 'Oreo', price: 65, categoryName: 'Frappe' },
  { id: 'b-coca', name: 'Coca-Cola 600 ml', price: 30, categoryName: 'Bebidas' },
  { id: 'b-agua', name: 'Agua natural', price: 20, categoryName: 'Bebidas' },
  { id: 't-orden', name: 'Orden de 5 tacos al pastor', price: 99, categoryName: 'Tacos' },
  { id: 't-pastor', name: 'Taco al pastor', price: 22, categoryName: 'Tacos' },
]
const name = (id: string | null) => (menu.find((m) => m.id === id) || { name: id === null ? '¿?' : id }).name

const cases: { text: string; expect: (d: ReturnType<typeof parseVoiceOrder>) => string[] }[] = [
  {
    text: 'van a ser 5 hamburguesas grandes con todo va a ser un pedido para llevar va a quedar en la casa de Joaquín está en el barrio El Pozo por donde vive Chalo más abajo va a pagar con uno de 500 el número es 961 872 0544',
    expect: (d) => [
      d.items.length === 1 && d.items[0].productId === 'h-grande' && d.items[0].quantity === 5 && /con todo/i.test(d.items[0].notes) ? '' : 'items',
      d.serviceType === 'delivery' ? '' : 'servicio',
      d.payWith === 500 ? '' : 'paga con',
      d.phone === '9618720544' ? '' : 'telefono',
      /joaqu/i.test(d.address) && /pozo/i.test(d.address) ? '' : 'direccion',
      /chalo/i.test(d.reference) ? '' : 'referencia',
    ],
  },
  {
    text: 'van a ser 5 hamburguesas grandes, una sin picante, una sin cebolla, una sin tomate y sin cebolla, y la otra va a ser sin piña. Va a ser para llevar.',
    expect: (d) => {
      const lines = d.items.map((i) => `${i.quantity}|${name(i.productId)}|${i.notes.toLowerCase()}`).sort()
      const want = ['1|Grande|', '1|Grande|sin cebolla', '1|Grande|sin picante', '1|Grande|sin piña', '1|Grande|sin tomate y sin cebolla'].sort()
      return [JSON.stringify(lines) === JSON.stringify(want) ? '' : 'lineas ' + JSON.stringify(lines), d.serviceType === 'takeaway' ? '' : 'servicio']
    },
  },
  {
    text: 'dos frappes de gansito, uno de oreo y unas papas a la francesa a nombre de Laura Méndez para recoger',
    expect: (d) => {
      const lines = d.items.map((i) => `${i.quantity}|${name(i.productId)}`).sort()
      return [JSON.stringify(lines) === JSON.stringify(['1|A la francesa', '1|Oreo', '2|Gansito'].sort()) ? '' : 'lineas ' + JSON.stringify(lines),
        d.customerName === 'Laura Méndez' ? '' : 'nombre ' + d.customerName, d.serviceType === 'takeaway' ? '' : 'servicio']
    },
  },
  {
    text: 'mesa 4 tres hamburguesas dobles y dos coca colas',
    expect: (d) => {
      const lines = d.items.map((i) => `${i.quantity}|${name(i.productId)}`).sort()
      return [JSON.stringify(lines) === JSON.stringify(['2|Coca-Cola 600 ml', '3|Doble'].sort()) ? '' : 'lineas ' + JSON.stringify(lines),
        d.table === 'Mesa 4' ? '' : 'mesa', d.serviceType === 'dine_in' ? '' : 'servicio']
    },
  },
  {
    text: 'dos órdenes de 5 tacos al pastor y tres tacos al pastor sin cebolla',
    expect: (d) => {
      const lines = d.items.map((i) => `${i.quantity}|${name(i.productId)}|${i.notes.toLowerCase()}`).sort()
      return [JSON.stringify(lines) === JSON.stringify(['2|Orden de 5 tacos al pastor|', '3|Taco al pastor|sin cebolla'].sort()) ? '' : 'lineas ' + JSON.stringify(lines)]
    },
  },
  {
    text: 'una hamburguesa y unas papas de gajo a domicilio calle 5 de mayo número 12 frente a la tienda paga con doscientos',
    expect: (d) => [
      d.items.some((i) => i.productId === null && i.alternatives.length === 3) ? '' : 'hamburguesa ambigua',
      d.items.some((i) => i.productId === 'p-gajo') ? '' : 'papas gajo',
      /5 de mayo/i.test(d.address) ? '' : 'direccion ' + d.address,
      /tienda/i.test(d.reference) ? '' : 'referencia ' + d.reference,
      d.payWith === 200 ? '' : 'paga con ' + d.payWith,
      d.serviceType === 'delivery' ? '' : 'servicio',
    ],
  },
  {
    text: 'dame un frappe de oreo sin crema y una coca',
    expect: (d) => {
      const lines = d.items.map((i) => `${i.quantity}|${name(i.productId)}|${i.notes.toLowerCase()}`).sort()
      return [JSON.stringify(lines) === JSON.stringify(['1|Coca-Cola 600 ml|', '1|Oreo|sin crema'].sort()) ? '' : 'lineas ' + JSON.stringify(lines)]
    },
  },
  {
    text: 'son dos grandes y una doble para aquí',
    expect: (d) => {
      const lines = d.items.map((i) => `${i.quantity}|${name(i.productId)}`).sort()
      return [JSON.stringify(lines) === JSON.stringify(['1|Doble', '2|Grande'].sort()) ? '' : 'lineas ' + JSON.stringify(lines), d.serviceType === 'dine_in' ? '' : 'servicio']
    },
  },
  {
    text: 'tres hamburguesas sencillas a domicilio en la colonia Centro calle Juárez 45 casa azul con un billete de 500 a nombre de Pedro',
    expect: (d) => [
      d.items.length === 1 && d.items[0].productId === 'h-sencilla' && d.items[0].quantity === 3 ? '' : 'items',
      /centro/i.test(d.address) && /ju[aá]rez 45/i.test(d.address) ? '' : 'direccion ' + d.address,
      /azul/i.test(d.reference) ? '' : 'referencia ' + d.reference,
      d.payWith === 500 ? '' : 'paga ' + d.payWith,
      d.customerName === 'Pedro' ? '' : 'nombre ' + d.customerName,
    ],
  },
  {
    text: 'dos tacos al pastor y una coca para llevar a nombre de Ana',
    expect: (d) => [d.serviceType === 'takeaway' ? '' : 'servicio ' + d.serviceType, d.customerName === 'Ana' ? '' : 'nombre ' + d.customerName, d.address === '' ? '' : 'direccion ' + d.address, d.items.length === 2 ? '' : 'items'],
  },
  {
    text: 'una doble a domicilio, llevarlo a la calle Hidalgo 8, paga con mil',
    expect: (d) => [/hidalgo 8/i.test(d.address) ? '' : 'direccion ' + d.address, d.payWith === 1000 ? '' : 'paga ' + d.payWith, d.items[0] && d.items[0].productId === 'h-doble' ? '' : 'item'],
  },
]

let ok = 0
cases.forEach((c, i) => {
  const d = parseVoiceOrder(c.text, menu)
  const errs = c.expect(d).filter(Boolean)
  if (!errs.length) ok++
  console.log(errs.length ? 'FAIL' : 'OK  ', `#${i + 1}`, errs.join(', '))
  if (errs.length || process.argv[2] === '-v') console.log(JSON.stringify({ ...d, items: d.items.map((x) => ({ ...x, product: name(x.productId) })) }, null, 1).slice(0, 1500))
})
console.log(`${ok}/${cases.length}`)
