// Después de `next build`: lista TODOS los archivos de la app (JS, CSS y fuentes) en
// .next/static/precache.json. El service worker (public/sw.js) la lee y los guarda en el dispositivo
// para que la app abra completa sin internet, no solo las pantallas que ya se visitaron.
const fs = require('fs')
const path = require('path')

const root = path.join(process.cwd(), '.next', 'static')
if (!fs.existsSync(root)) { console.log('[precache] no hay .next/static: nada que listar'); process.exit(0) }

const files = []
;(function walk(dir) {
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name)
        if (fs.statSync(full).isDirectory()) { walk(full); continue }
        if (/\.(js|css|woff2?|ttf)$/.test(name) && !/\.map$/.test(name)) {
            files.push('/_next/static/' + path.relative(root, full).split(path.sep).join('/'))
        }
    }
})(root)

let buildId = ''
try { buildId = fs.readFileSync(path.join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim() } catch { /* sin BUILD_ID */ }
files.sort()
fs.writeFileSync(path.join(root, 'precache.json'), JSON.stringify({ buildId, files }))
console.log('[precache] ' + files.length + ' archivos listados (build ' + (buildId || '?') + ')')
