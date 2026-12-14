#!/usr/bin/env node
/**
 * QA del sistema de diseño de GastroOS.
 *
 *   node scripts/design-system/qa-check.cjs           # informe
 *   node scripts/design-system/qa-check.cjs --strict  # sale con código 1 si hay bloqueantes
 *
 * Bloqueantes: diálogos nativos (alert/confirm/prompt), variables CSS sin definir.
 * Informativos: colores en duro, emojis en interfaz, estilos en línea por archivo.
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..', '..', 'src')
const strict = process.argv.includes('--strict')

function walk(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name)
        if (e.isDirectory()) walk(p, out)
        else out.push(p)
    }
    return out
}
const rel = (p) => path.relative(path.join(ROOT, '..'), p).replace(/\\/g, '/')
const files = walk(ROOT)
const tsx = files.filter((f) => /\.(tsx|ts)$/.test(f))
const css = files.filter((f) => f.endsWith('.css'))

// Excepciones documentadas (ver docs/apple-design-system/06-REGLAS-DE-DISENO.md)
const COLOR_EXCEPTIONS = [
    'src/styles/tokens.css',              // definición de tokens
    'src/app/global-error.tsx',           // sin CSS global disponible
    'src/app/layout.tsx',                 // themeColor del viewport y script de arranque
    'src/app/manifest.ts',                // colores del manifiesto PWA
    'src/lib/print/',                     // contrato de impresión
    'src/app/m/',                         // menú público: superficie de marca del negocio (colores propios)
    'src/app/api/',                       // plantillas de servidor
    'src/app/(auth)/components/GoogleSignInButton.tsx', // colores oficiales del logotipo de Google
    'src/app/dashboard/settings/whatsapp/WaPair.tsx',   // simulación de la pantalla de WhatsApp
    'src/app/dashboard/settings/whatsapp/whatsapp.module.css', // burbuja y simulación de WhatsApp
]
const EMOJI_EXCEPTIONS = [
    'src/lib/whatsapp/templates.ts',      // contenido de los mensajes a clientes
    'src/app/api/whatsapp/',              // mensaje de prueba de WhatsApp
    'src/app/dashboard/settings/whatsapp/WaPair.tsx', // simulación de la pantalla del celular
]
const isExc = (f, list) => list.some((x) => rel(f).startsWith(x))

const stripPrint = (s) => {
    // Quita bloques @media print (contrato de impresión: no se normalizan)
    let out = '', i = 0
    const re = /@media\s+print[^{]*\{/g
    let m
    while ((m = re.exec(s))) {
        out += s.slice(i, m.index)
        let depth = 1, j = re.lastIndex
        while (j < s.length && depth) { if (s[j] === '{') depth++; else if (s[j] === '}') depth--; j++ }
        i = j; re.lastIndex = j
    }
    return out + s.slice(i)
}

const report = { native: [], undefinedVars: [], colors: [], emoji: [], inline: [] }

// 1) Diálogos nativos
for (const f of tsx) {
    const s = fs.readFileSync(f, 'utf8')
    s.split('\n').forEach((line, i) => {
        if (/(^|[^\w.])(window\.)?(alert|confirm|prompt)\s*\(/.test(line) && !/\/\/|\*/.test(line.trim().slice(0, 2))) {
            if (/useDialog|const \{ (confirm|alert)|await (confirm|alert)\(\{/.test(line)) return
            report.native.push(`${rel(f)}:${i + 1}  ${line.trim().slice(0, 90)}`)
        }
    })
}

// 2) Variables CSS usadas y no definidas
const defined = new Set()
const used = new Map()
for (const f of [...css, ...tsx]) {
    const s = fs.readFileSync(f, 'utf8')
    for (const m of s.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1])
    for (const m of s.matchAll(/['"`]\s*(--[\w-]+)['"`]\s*[:,]/g)) defined.add(m[1]) // style={{ '--x': … }}
    for (const m of s.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
        if (m[2]) continue // con valor de respaldo: no es error
        if (!used.has(m[1])) used.set(m[1], rel(f))
    }
}
for (const [v, where] of used) if (!defined.has(v)) report.undefinedVars.push(`${v}  (p. ej. ${where})`)

// 3) Colores en duro
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/g
for (const f of [...css, ...tsx]) {
    if (isExc(f, COLOR_EXCEPTIONS)) continue
    let s = fs.readFileSync(f, 'utf8')
    if (f.endsWith('.css')) s = stripPrint(s)
    // Se permiten negro/blanco translúcidos (sombras, velos, brillos): son neutros por definición.
    const neutral = /rgba?\(\s*(0\s*,\s*0\s*,\s*0|255\s*,\s*255\s*,\s*255)\s*[,)]/g
    const hits = (s.replace(neutral, '').match(COLOR_RE) || [])
    // Ignorar entidades HTML (&#123;) y anclas de URL
    const real = hits.filter((h) => !/^#\d+$/.test(h))
    if (real.length) report.colors.push(`${rel(f)}: ${real.length}`)
}

// 4) Emojis en interfaz
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}]/u
for (const f of tsx) {
    if (isExc(f, EMOJI_EXCEPTIONS)) continue
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (EMOJI_RE.test(line)) report.emoji.push(`${rel(f)}:${i + 1}  ${line.trim().slice(0, 80)}`)
    })
}

// 5) Estilos en línea por archivo (informativo)
for (const f of tsx) {
    const n = (fs.readFileSync(f, 'utf8').match(/style=\{\{/g) || []).length
    if (n >= 5) report.inline.push([rel(f), n])
}
report.inline.sort((a, b) => b[1] - a[1])

const section = (title, list, max = 40) => {
    console.log(`\n${title}: ${list.length}`)
    list.slice(0, max).forEach((x) => console.log('  - ' + (Array.isArray(x) ? `${x[0]}: ${x[1]}` : x)))
    if (list.length > max) console.log(`  … y ${list.length - max} más`)
}
section('BLOQUEANTE · diálogos nativos (alert/confirm/prompt)', report.native)
section('BLOQUEANTE · variables CSS sin definir', report.undefinedVars)
section('Colores en duro fuera de tokens (archivos)', report.colors)
section('Emojis en la interfaz', report.emoji)
section('Archivos con ≥5 estilos en línea', report.inline, 20)

const blocking = report.native.length + report.undefinedVars.length
console.log(`\nResultado: ${blocking ? `${blocking} bloqueantes` : 'sin bloqueantes'}`)
if (strict && blocking) process.exit(1)
