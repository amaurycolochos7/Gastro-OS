import { ticketItemName as t } from 'file:///C:/Users/Amaury/.gemini/antigravity/scratch/Gastro-OS-redesign/src/lib/print/item-label.ts'
const cases: [string, string | null, string][] = [
  ['Grande', 'Hamburguesa', 'Hamb. Grande'], ['Grande', 'Hamburguesas', 'Hamb. Grande'],
  ['Gansito', 'Frappe', 'Frappe Gansito'], ['Oreo', 'Frappes', 'Frappes Oreo'],
  ['A la francesa', 'Papas', 'Papas a la francesa'], ['Papas a la francesa', 'Papas', 'Papas a la francesa'],
  ['Coca-Cola 600 ml', 'Bebidas', 'Coca-Cola 600 ml'], ['Quesadilla de queso', 'Quesadillas', 'Quesadilla de queso'],
  ['Orden de 5 tacos al pastor', 'Tacos', 'Orden de 5 tacos al pastor'], ['Hawaiana', 'Pizzas', 'Pizza Hawaiana'],
  ['Sencillo', null, 'Sencillo'], ['Clásica', 'Hamburguesas clásicas', 'Hamb. Clásica'],
]
let ok = 0
for (const [n, c, exp] of cases) { const got = t(n, c); console.log(got === exp ? 'OK  ' : 'FAIL', JSON.stringify([n, c]), '→', got, got === exp ? '' : `(esperado ${exp})`); if (got === exp) ok++ }
console.log(ok + '/' + cases.length)
