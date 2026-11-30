#!/usr/bin/env node
/**
 * Genera docs/apple-design-system/12-MATRIZ-DE-COBERTURA.md a partir de evidencias reales:
 *   node scripts/design-system/coverage-matrix.cjs <report.json de capturas> <functional.json>
 *
 * Estado final:
 *   Verificado   → capturada sin desbordamiento ni errores de página en todos los anchos
 *                  Y con prueba funcional correcta (o sin flujo funcional propio).
 *   Implementado → rediseñada, pero falta evidencia (sin captura o con prueba pendiente/fallida).
 *   No aplica    → sin interfaz (redirecciones).
 */
const fs = require('fs')
const path = require('path')
const [reportPath, functionalPath] = process.argv.slice(2)
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
const functional = functionalPath && fs.existsSync(functionalPath) ? JSON.parse(fs.readFileSync(functionalPath, 'utf8')) : []
const fn = Object.fromEntries(functional.map((r) => [r.id, r]))

// id, ruta, módulo, archivo, antes, cambios, componentes, rutas capturadas (patrón), pruebas funcionales
const ROWS = [
    ['R01', '/login', 'Acceso', '(auth)/login/page.tsx', 'Hero con foto, estilos propios', 'AuthHeroLayout, errores traducidos', 'FormField, Input, Button, InlineAlert', ['/login'], []],
    ['R02', '/register', 'Acceso', '(auth)/register/page.tsx', 'Formulario recortado en pantallas bajas', 'Scroll natural, requisitos en vivo, Términos públicos', 'FormField, Input, Checkbox, InlineAlert', ['/register'], ['F15']],
    ['R03', '/register/verify', 'Acceso', '(auth)/register/verify/page.tsx', 'Estilos en línea', 'AccountStatus', 'AccountStatus, buttonClass', ['/register/verify'], []],
    ['R04', '/forgot-password', 'Acceso', '(auth)/forgot-password/page.tsx', 'Estilos propios', 'AuthHeroLayout', 'FormField, Input, Button', ['/forgot-password'], []],
    ['R05', '/reset-password', 'Acceso', '(auth)/reset-password/page.tsx', 'Estilos propios', 'AuthHeroLayout, requisitos', 'FormField, Input, PasswordToggle', ['/reset-password'], []],
    ['R06', '/onboarding', 'Acceso', '(auth)/onboarding/page.tsx', 'Emojis, estilos en línea', 'Asistente por pasos', 'Steps, choice, FormField, InlineAlert', ['nuevo:/dashboard'], []],
    ['R07', '/terms', 'Legal', 'terms/page.tsx', 'Estilos en línea; privada', 'Plantilla de lectura; pública exacta', 'reading', ['/terms'], ['F14']],
    ['R08', '/terms/accept', 'Legal', 'terms/accept/page.tsx', 'Estilos en línea', 'AccountStatus', 'AccountStatus, Button, InlineAlert', ['sinterminos:/dashboard'], ['F14']],
    ['R09', '/account/blocked', 'Cuenta', 'account/blocked/page.tsx', 'Degradado, estilos en línea', 'AccountStatus', 'AccountStatus, Button', ['eliminado:/dashboard'], []],
    ['R10', '/account/suspended', 'Cuenta', 'account/suspended/page.tsx', 'styled-jsx, fondo falso desenfocado', 'AccountStatus, motivo', 'AccountStatus, Spinner', ['suspendido:/dashboard'], []],
    ['R11', '/billing/upgrade', 'Cuenta', 'billing/upgrade/page.tsx', 'CSS en cadena, morado propio', 'AccountStatus + opciones de plan', 'AccountStatus, Badge, buttonClass', ['vencido:/dashboard'], []],
    ['R12', '/dashboard', 'Inicio', 'dashboard/page.tsx', 'Tarjetas sin roles, consultas en serie', 'Centro de control por rol, paralelo', 'PageHeader, StatCard, ButtonLink, InlineAlert, Skeleton', ['/dashboard'], []],
    ['R13', '/dashboard/pos', 'POS', 'dashboard/pos/page.tsx', 'Sin búsqueda global, 14 modales manuales, emojis', 'Búsqueda, alta rápida, atajos, Modal', 'SearchInput, Icon, Modal, QuantityControl, LimitReachedModal', ['/dashboard/pos'], ['F01', 'F02', 'F03']],
    ['R14', '/dashboard/orders', 'Órdenes', 'dashboard/orders/page.tsx', '?open= ignorado, alert()', 'Filtros, Drawer, deep link', 'DataTable, Drawer, Textarea, useToast', ['/dashboard/orders'], ['F04']],
    ['R15', '/dashboard/kitchen', 'Cocina', 'dashboard/kitchen/page.tsx', 'AudioContext rompía iOS 12', 'Reescrita, prioridad por tiempo', 'Icon, kds-*', ['/dashboard/kitchen'], ['F12']],
    ['R16', '/dashboard/cash', 'Caja', 'dashboard/cash/page.tsx', '3 alert(), modales manuales', 'Toast/diálogo, Modal, iconos', 'Modal, KeyValue, Button, Icon', ['/dashboard/cash'], ['F10']],
    ['R17', '/dashboard/menu', 'Menú', 'dashboard/menu/page.tsx', 'Errores silenciosos, × anidado', 'Búsqueda, categorías centralizadas', 'Chips, ListGroup, Modal, FormField', ['/dashboard/menu'], ['F06']],
    ['R18', '/dashboard/menu/recipes', 'Recetas', 'dashboard/menu/recipes/page.tsx', 'Huérfana; guardaba por tecla', 'Enlazada, guarda al salir, aviso honesto', 'ListGroup, Card, Modal', ['/dashboard/menu/recipes'], []],
    ['R19', '/dashboard/inventory', 'Inventario', 'dashboard/inventory/page.tsx', 'Sin búsqueda ni filtros', 'Indicadores, filtros, movimiento conmutable', 'StatCard, Chips, SegmentedControl, Switch, Modal', ['/dashboard/inventory'], ['F05']],
    ['R20', '/dashboard/analytics', 'Analítica', 'dashboard/analytics/page.tsx', 'Bucle infinito de consultas', 'Corregido; tabla con participación', 'StatCard, DataTable', ['/dashboard/analytics'], []],
    ['R21', '/dashboard/reports', 'Reportes', 'dashboard/reports/page.tsx', 'Huérfana; emoji de aviso', 'Indicadores, barras, top 10', 'StatCard, InlineAlert, ProgressBar, ListRow', ['/dashboard/reports'], ['F11']],
    ['R22', '/dashboard/audit', 'Auditoría', 'dashboard/audit/page.tsx', 'Modal manual, JSON expuesto', 'Drawer, datos técnicos plegables', 'DataTable, Drawer, KeyValue, Badge', ['/dashboard/audit'], ['F08']],
    ['R23', '/dashboard/settings/business', 'Negocio', 'dashboard/settings/business/page.tsx', 'Checkboxes sueltos', 'Ajustes con Switch', 'Switch, ui-settings, useToast', ['/dashboard/settings/business'], ['F07']],
    ['R24', '/dashboard/settings/team', 'Equipo', 'dashboard/settings/team/page.tsx', 'Rol inicial erróneo; reenvío falso', 'Tabla/lista, correcciones', 'DataTable, Modal, FormField, StatusIndicator', ['/dashboard/settings/team'], ['F09']],
    ['R25', '/dashboard/settings/whatsapp', 'WhatsApp', 'dashboard/settings/whatsapp/page.tsx', 'Switch y tabla propios', 'Secciones, componentes del sistema', 'Switch, DataTable, FormField, Badge', ['/dashboard/settings/whatsapp'], []],
    ['R26', '/dashboard/settings/printing', 'Impresión', 'dashboard/settings/printing/page.tsx', 'Botones y tabla propios', 'Secciones, componentes del sistema', 'KeyValue, Switch, SegmentedControl, DataTable', ['/dashboard/settings/printing'], []],
    ['R27', '/dashboard/settings/plan', 'Mi plan', 'dashboard/settings/plan/page.tsx', 'Huérfana; .single() frágil', 'Contexto, uso del plan', 'Card, KeyValue, ProgressBar, Badge', ['/dashboard/settings/plan'], []],
    ['R28', '/admin/businesses', 'Admin', 'admin/businesses/page.tsx + layout.tsx', 'Cabecera oscura, título invisible, emojis, confirm()', 'Barra del sistema; tabla/lista, panel con pestañas y modales del sistema; avisos con Deshacer', 'Page, DataTable, Drawer, Tabs, Modal, InlineAlert, useToast', ['/admin/businesses'], ['F13']],
    ['R29', '/admin', 'Admin', 'admin/page.tsx', 'Redirección', '—', '—', [], []],
    ['R30', '/', 'Raíz', 'page.tsx', 'Redirección', '—', '—', [], []],
    ['R31', '404 / error', 'Errores', 'not-found.tsx, error.tsx, global-error.tsx, dashboard/error.tsx', 'No existían', 'Nuevas, sin detalles técnicos', 'AccountStatus, ErrorState', ['/no-existe'], []],
]

function shotsFor(pattern) {
    const [acct, route] = pattern.includes(':') ? pattern.split(':') : [null, pattern]
    return report.filter((r) => r.route === route && (!acct || (r.account || '').startsWith(acct + '@')))
}

const lines = []
lines.push('# 12 · Matriz de cobertura')
lines.push('')
lines.push('Generada por `scripts/design-system/coverage-matrix.cjs` con las evidencias de esta fase:')
lines.push(`capturas automatizadas (${report.length} pantallas, anchos ${[...new Set(report.map((r) => r.viewport.split('x')[0]))].join(', ')} px, todas las cuentas de prueba) y ${functional.length} pruebas funcionales.`)
lines.push('')
lines.push('**Implementado** en filas con riesgo V2/V3/V6 = evidencia automática correcta, pero falta la verificación real (impresora, bot de WhatsApp, cierre de caja completo).')
lines.push('')
lines.push('**Verificado** = capturada en todos los anchos sin desbordamiento horizontal ni errores de página **y** con su prueba funcional correcta (si tiene flujo propio). Las rutas solo revisadas en código quedan como **Implementado**.')
lines.push('')
lines.push('| ID | Ruta | Módulo | Archivo | Estado anterior | Cambios | Componentes | Compat. Safari 12 | Responsive | Accesibilidad | Pruebas funcionales | Evidencia | Riesgos | Estado final |')
lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
const counts = {}
for (const [id, route, mod, file, before, changes, comps, patterns, tests] of ROWS) {
    if (!patterns.length && changes === '—') {
        lines.push(`| ${id} | \`${route}\` | ${mod} | \`${file}\` | ${before} | — | — | — | — | — | — | — | — | No aplica |`)
        counts['No aplica'] = (counts['No aplica'] || 0) + 1
        continue
    }
    const shots = patterns.flatMap(shotsFor)
    const widths = [...new Set(shots.map((s) => s.viewport.split('x')[0]))]
    const overflow = shots.filter((s) => s.overflowX)
    const pageErrors = shots.filter((s) => (s.errors || []).some((e) => !/WebSocket|status of 404/.test(e)))
    const respOk = shots.length > 0 && !overflow.length
    const testRes = tests.map((t) => fn[t]).filter(Boolean)
    const testsOk = tests.length === 0 || (testRes.length === tests.length && testRes.every((t) => t.ok))
    const testsTxt = tests.length ? tests.map((t) => `${t} ${fn[t] ? (fn[t].ok ? '✔' : '✘') : 'pendiente'}`).join(', ') : 'sin flujo propio'
    const risk = { R16: 'cierre completo no ejecutado (V6)', R19: 'escritura no atómica (S2)', R18: 'recetas sin efecto en stock (P1)', R25: 'sin bot en local (V3)', R26: 'impresión física (V2)', R15: 'Realtime local (V4)', R13: 'iPad físico (V1)', R28: 'marcado propio pendiente' }[id] || '—'
    // Rutas cuya verificación real depende de algo no disponible en esta fase (dispositivo, bot, impresora,
    // flujo que altera un turno real) quedan como Implementado aunque la evidencia automática sea buena.
    const partial = { R16: true, R25: true, R26: true }[id]
    let state = 'Implementado'
    if (respOk && !pageErrors.length && testsOk) state = partial ? 'Implementado' : 'Verificado'
    counts[state] = (counts[state] || 0) + 1
    const evidence = shots.length ? `${shots.length} capturas (${widths.length} anchos)` : 'sin captura'
    lines.push(`| ${id} | \`${route}\` | ${mod} | \`${file}\` | ${before} | ${changes} | ${comps} | estática ✔ | ${shots.length ? (respOk ? '✔ sin desbordamiento' : `✘ ${overflow.length} con desbordamiento`) : 'sin captura'} | componentes del sistema | ${testsTxt} | ${evidence} | ${risk} | **${state}** |`)
}
lines.push('')
lines.push('## Resumen')
for (const [k, v] of Object.entries(counts)) lines.push(`- ${k}: ${v}`)
lines.push('')
lines.push('Compatibilidad Safari 12: verificación estática del build (`check-compat.cjs`, 0 problemas); falta la prueba en el iPad físico (V1), por eso ninguna fila declara compatibilidad probada en dispositivo.')
lines.push('')
lines.push('## Modales e interfaces sin ruta')
lines.push('')
lines.push('| Interfaz | Dónde | Componente | Evidencia |')
lines.push('|---|---|---|---|')
const modals = [
    ['Personalizar producto', 'POS', 'Modal', 'F02'], ['Cobro (pago) y Venta completada', 'POS', 'pay-overlay (fase previa)', 'F03'],
    ['Cancelar orden', 'POS', 'Modal crítico', 'código'], ['¿Imprimir ticket? tras cobrar', 'POS', 'pos-print-prompt + Icon', 'código'],
    ['Límite del plan', 'POS · Menú · Equipo', 'LimitReachedModal', 'código'], ['Detalle de orden', 'Órdenes', 'Drawer', 'F04'],
    ['Motivo de cancelación / anulación / reembolso', 'Órdenes', 'Modal + Textarea', 'código'], ['Asistente de cierre de caja', 'Caja', 'cw-* + Icon', 'código'],
    ['Corte realizado', 'Caja', 'Modal', 'código'], ['Detalle de movimiento', 'Caja', 'Modal + KeyValue', 'código'],
    ['Nuevo / editar producto', 'Menú', 'Modal + FormField', 'F06'], ['Categorías', 'Menú', 'Modal', 'código'],
    ['Agregar ingrediente', 'Recetas', 'Modal', 'código'], ['Nuevo artículo', 'Inventario', 'Modal + Switch', 'código'],
    ['Movimiento de stock', 'Inventario', 'Modal + SegmentedControl', 'F05'], ['Agregar empleado', 'Equipo', 'Modal', 'F09'],
    ['Cambiar rol', 'Equipo', 'Modal', 'código'], ['Detalle de auditoría', 'Auditoría', 'Drawer', 'F08'],
    ['Confirmaciones (eliminar, quitar acceso, salir…)', 'Global', 'useDialog → AlertDialog', 'F06, F13'],
    ['Aviso de novedades', 'Panel', 'Modal', 'código'], ['Pantalla completa (guía)', 'Panel', 'Modal', 'código'],
    ['Toasts', 'Global', 'ToastProvider', 'F06, F07'], ['Sin acceso', 'Panel', 'RequireAccess + EmptyState', 'F11'],
]
for (const [a, b, c, d] of modals) lines.push(`| ${a} | ${b} | ${c} | ${d.split(', ').map((x) => (fn[x] ? `${x} ${fn[x].ok ? '✔' : '✘'}` : x)).join(', ')} |`)
lines.push('')
lines.push('"código" = migrado y revisado en código y capturas de su pantalla, sin prueba funcional automatizada propia.')

const out = path.join(__dirname, '..', '..', 'docs', 'apple-design-system', '12-MATRIZ-DE-COBERTURA.md')
fs.writeFileSync(out, lines.join('\n') + '\n')
console.log('escrito', out, counts)
