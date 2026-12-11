// Horario del bot de WhatsApp (sin red, sin IA real). Se corre con:
//   node --import ./scripts/design-system/unit/register.mjs scripts/design-system/unit/schedule.test.ts
import assert from 'node:assert/strict'
import { scheduleStatus, parseSchedule, scheduleSummary, type BotSchedule } from '../../../src/lib/whatsapp/chatbot/schedule.ts'
import { runTurn } from '../../../src/lib/whatsapp/chatbot/engine.ts'
import { DEFAULT_BOT_SETTINGS, emptyState, type BotSettings, type Menu, type MenuProduct } from '../../../src/lib/whatsapp/chatbot/types.ts'

let n = 0
const ok = (name: string, fn: () => void | Promise<void>) => Promise.resolve(fn()).then(() => { n++; console.log('OK  ' + name) })

// México es UTC-6 todo el año (sin horario de verano desde 2022). 2026-12-11 es viernes.
const mx = (iso: string) => new Date(iso.replace(/Z?$/, '') + '-06:00')
const burger: BotSchedule = { enabled: true, open: '18:00', close: '22:30', days: [0, 1, 2, 3, 4, 5, 6] }

const product: MenuProduct = { id: 'p1', code: 'P1', name: 'Grande', price: 90, description: '', categoryName: 'Hamburguesa', categoryCode: 'C1' }
const menu: Menu = {
  categories: [{ code: 'C1', id: 'c1', name: 'Hamburguesa', products: [product] }],
  available: [product], unavailableNames: [], byId: new Map([['p1', product]]), byCode: new Map([['P1', product]]),
}
const settings = (schedule: BotSchedule): BotSettings => ({ ...DEFAULT_BOT_SETTINGS, enabled: true, schedule })
let aiCalls = 0
let lastSystem = ''
const model = async (messages: { role: string; content: string }[]) => {
  aiCalls++
  lastSystem = messages[0]?.content || ''
  return { content: JSON.stringify({ intent: 'greeting', replies: ['Hola'], show_menu: 'none', order: { changes: [], service_type: 'unknown', address: '', customer_name: '', pay_kind: 'unknown', pay_amount: 0 }, ingredients: 'unanswered', ready_to_confirm: false, customer_confirmed: false, asked_anything_else: false, accepts_proposal: false, menu_category: '' }), tokens: 10 }
}
const turn = (state = emptyState(), now: Date, sched = burger, text = 'Buenas tardes ya tiene servicio?') =>
  runTurn({ businessName: 'Burger Club', settings: settings(sched), menu, state, history: [], input: { text, location: null, pushname: '', known: null }, callModel: model as never, now })

;(async () => {
  await ok('4:02 p.m. con horario 6 p.m.–10:30 p.m.: cerrado, abre hoy a las 6:00 p.m.', () => {
    const s = scheduleStatus(burger, mx('2026-12-11T16:02:00'))
    assert.equal(s.kind, 'closed')
    if (s.kind === 'closed') { assert.equal(s.whenLabel, 'hoy a las 6:00 p.m.'); assert.equal(s.closesAt, '22:30') }
  })
  await ok('7:00 p.m.: abierto hasta las 10:30 p.m.', () => {
    const s = scheduleStatus(burger, mx('2026-12-11T19:00:00'))
    assert.deepEqual(s, { kind: 'open', closesAt: '22:30', untilLabel: '10:30 p.m.' })
  })
  await ok('10:30 p.m. en punto ya está cerrado; 11 p.m. abre mañana', () => {
    assert.equal(scheduleStatus(burger, mx('2026-12-11T22:29:00')).kind, 'open')
    const s = scheduleStatus(burger, mx('2026-12-11T23:00:00'))
    assert.equal(s.kind, 'closed')
    if (s.kind === 'closed') assert.equal(s.whenLabel, 'mañana a las 6:00 p.m.')
  })
  await ok('apertura exacta 6:00 p.m. abre; 5:59 p.m. no', () => {
    assert.equal(scheduleStatus(burger, mx('2026-12-11T18:00:00')).kind, 'open')
    assert.equal(scheduleStatus(burger, mx('2026-12-11T17:59:00')).kind, 'closed')
  })
  await ok('horario que cruza la medianoche (6 p.m.–2 a.m.): 1 a.m. sigue abierto, 3 a.m. cerrado', () => {
    const night: BotSchedule = { ...burger, close: '02:00' }
    assert.equal(scheduleStatus(night, mx('2026-12-12T01:00:00')).kind, 'open')
    assert.equal(scheduleStatus(night, mx('2026-12-12T03:00:00')).kind, 'closed')
  })
  await ok('solo viernes y sábado: un domingo dice "el viernes a las 6:00 p.m."', () => {
    const fs: BotSchedule = { ...burger, days: [5, 6] }
    const s = scheduleStatus(fs, mx('2026-12-13T17:00:00')) // domingo
    assert.equal(s.kind, 'closed')
    if (s.kind === 'closed') assert.equal(s.whenLabel, 'el viernes a las 6:00 p.m.')
  })
  await ok('sin horario activado: siempre atiende (como antes)', () => {
    assert.equal(scheduleStatus({ ...burger, enabled: false }, mx('2026-12-11T04:00:00')).kind, 'always')
  })
  await ok('parseSchedule ignora basura y respeta lo válido', () => {
    assert.equal(parseSchedule(null).enabled, false)
    assert.equal(parseSchedule({ enabled: true, open: '25:00', close: 'x', days: [9, 'a'] }).enabled, false)
    const p = parseSchedule({ enabled: true, open: '18:00', close: '22:30', days: [1, 2, 2, 5] })
    assert.deepEqual(p.days, [1, 2, 5])
    assert.equal(scheduleSummary(burger), 'todos los días de 6:00 p.m. a 10:30 p.m.')
  })

  // ── el bot ──
  await ok('fuera de horario el bot NO llama a la IA y dice que no hay servicio y a qué hora abre', async () => {
    aiCalls = 0
    const r = await turn(emptyState(), mx('2026-12-11T16:02:00'))
    assert.equal(aiCalls, 0)
    assert.equal(r.reason, 'cerrado')
    const txt = r.parts.join(' ')
    assert.match(txt, /no tenemos servicio/)
    assert.match(txt, /hoy a las 6:00 p\.m\./)
    assert.match(txt, /10:30 p\.m\./)
    assert.doesNotMatch(txt, /Sí, tenemos servicio/)
    assert.equal(r.state.greeted, false, 'al abrir debe saludar y mandar el menú normal')
  })
  await ok('si insiste, el 2.º aviso es corto y al 4.º se calla (sin gastar IA)', async () => {
    aiCalls = 0
    const t = mx('2026-12-11T16:05:00')
    let st = (await turn(emptyState(), t)).state
    const r2 = await turn(st, t); st = r2.state
    assert.equal(r2.parts.length, 1); assert.match(r2.parts[0], /Seguimos sin servicio/)
    const r3 = await turn(st, t); st = r3.state
    assert.equal(r3.parts.length, 1)
    const r4 = await turn(st, t)
    assert.equal(r4.parts.length, 0); assert.equal(r4.reason, 'cerrado_silencio')
    assert.equal(aiCalls, 0)
  })
  await ok('al día siguiente vuelve a avisar completo', async () => {
    let st = emptyState(); st.closedDay = '2026-12-11'; st.closedNotices = 3
    const r = await turn(st, mx('2026-12-12T10:00:00'))
    assert.equal(r.parts.length, 2)
  })
  await ok('cliente con pedido ya en el local sigue atendiéndose aunque haya cerrado', async () => {
    aiCalls = 0
    const st = emptyState(); st.sentItems = [{ productId: 'p1', quantity: 1 } as never]; st.waOrderId = 'x'; st.stage = 'confirmed'
    await turn(st, mx('2026-12-11T23:30:00'), burger, 'agrégale una papas')
    assert.equal(aiCalls, 1)
  })
  await ok('abierto: llama a la IA y le dice que AHORA está abierto con su horario', async () => {
    aiCalls = 0
    const r = await turn(emptyState(), mx('2026-12-11T19:00:00'))
    assert.equal(aiCalls, 1)
    assert.notEqual(r.reason, 'cerrado')
    assert.match(lastSystem, /AHORA estamos ABIERTOS/)
    assert.match(lastSystem, /hasta las 10:30 p\.m\./)
  })
  await ok('sin horario configurado: no cambia nada (IA responde como siempre)', async () => {
    aiCalls = 0
    await turn(emptyState(), mx('2026-12-11T16:00:00'), { ...burger, enabled: false })
    assert.equal(aiCalls, 1)
    assert.doesNotMatch(lastSystem, /HORARIO DE SERVICIO/)
  })
  console.log(`\n${n} pruebas OK`)
})().catch((e) => { console.error('FALLA:', e.message); process.exit(1) })
