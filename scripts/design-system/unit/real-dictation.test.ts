import { parseVoiceOrder } from '../../../src/lib/pos/voice-order.ts'
const menu = [
  { id: 'h-grande', name: 'Grande', price: 90, categoryName: 'Hamburguesa' },
  { id: 'f-crisscot', name: 'Crisscot', price: 55, categoryName: 'Frappe' },
  { id: 'p-francesa', name: 'A la Francesa', price: 55, categoryName: 'Papas' },
]
for (const text of [
  'Cinco hamburguesas grandes de Mauri Gordillo Macán, el número es 961 877 2054. Una va a ser con todo, otra va a ser sin picante y sin cebolla, y las otras tres sin piña.',
  'Pedido para Amaury Gordillo, cinco hamburguesas grandes, una con todo y otra sin cebolla, dos frappes de crisco y unas papas a la francesa, a domicilio, su número es nueve seis uno ocho siete dos cero cinco cuatro cuatro, paga con 500.',
]) {
  const d = parseVoiceOrder(text, menu)
  console.log(JSON.stringify({ items: d.items.map(i => `${i.quantity}× ${i.productId} [${i.notes}]`), name: d.customerName, phone: d.phone, service: d.serviceType, pay: d.payWith }))
}
