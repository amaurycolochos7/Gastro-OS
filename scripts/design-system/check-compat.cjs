#!/usr/bin/env node
/**
 * Control de compatibilidad Safari 12 (iPad mini 2) sobre el BUILD (.next).
 *  - JS: cada chunk del cliente debe parsear como ES2019 (sin ?. ?? #privados, etc.).
 *  - CSS: sin `inset:`, `aspect-ratio`, `:is(`, `:where(`, `color-mix(`, `:has(`.
 * Uso: npm run build && node scripts/design-system/check-compat.cjs
 */
const fs = require('fs')
const path = require('path')
const acorn = require(require.resolve('acorn', { paths: [process.cwd(), path.join(process.cwd(), 'node_modules/next/dist/compiled')] }))

function walk(d) {
    return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]))
}

let problems = 0
const js = walk('.next/static/chunks').filter((f) => f.endsWith('.js'))
for (const f of js) {
    const src = fs.readFileSync(f, 'utf8')
    try {
        acorn.parse(src, { ecmaVersion: 2019, sourceType: 'script', allowHashBang: true })
    } catch (e) {
        problems++
        console.log(`JS > ES2019: ${f} → ${e.message} … ${JSON.stringify(src.slice(Math.max(0, e.pos - 50), e.pos + 30))}`)
    }
    if (/\(\?<[=!]/.test(src)) { problems++; console.log(`Regex lookbehind: ${f}`) }
}

const FORBIDDEN = [/(^|[;{\s])inset\s*:/, /aspect-ratio\s*:/, /:is\(/, /:where\(/, /color-mix\(/, /:has\(/]
const css = walk('.next/static/css').filter((f) => f.endsWith('.css'))
for (const f of css) {
    const src = fs.readFileSync(f, 'utf8')
    for (const re of FORBIDDEN) {
        const m = src.match(re)
        if (m) { problems++; console.log(`CSS no compatible (${re}): ${f} … ${src.slice(Math.max(0, m.index - 60), m.index + 40)}`) }
    }
}

console.log(`${js.length} chunks JS y ${css.length} CSS revisados · problemas: ${problems}`)
process.exit(problems ? 1 : 0)
