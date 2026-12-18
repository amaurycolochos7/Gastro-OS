// Entorno local aislado. Uso: node docker/local/env.mjs <up|migrate|reset|down|psql "SQL">
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const envFile = join(here, '.env')
const b64 = (v) => Buffer.from(v).toString('base64url')

function jwt(role, secret) {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    const body = b64(JSON.stringify({ role, iss: 'local', iat: 1700000000, exp: 2000000000 }))
    return `${head}.${body}.${createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`
}

function ensureEnv() {
    if (existsSync(envFile)) return
    const secret = randomBytes(32).toString('hex')
    writeFileSync(envFile, [
        `POSTGRES_PASSWORD=${randomBytes(16).toString('hex')}`,
        `JWT_SECRET=${secret}`,
        `JWT_JWKS=${JSON.stringify({ keys: [{ kty: 'oct', k: b64(secret), alg: 'HS256' }] })}`,
        `SECRET_KEY_BASE=${randomBytes(48).toString('hex')}`,
        `ANON_KEY=${jwt('anon', secret)}`,
        `SERVICE_ROLE_KEY=${jwt('service_role', secret)}`,
    ].join('\n') + '\n')
}

export function readEnv() {
    ensureEnv()
    return Object.fromEntries(readFileSync(envFile, 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
}

const compose = (...a) => execFileSync('docker', ['compose', '-f', join(here, 'compose.yml'), '--env-file', envFile, ...a], { stdio: 'inherit' })

export function psql(sql, { quiet = false, user = 'postgres' } = {}) {
    return execFileSync('docker', ['exec', '-i', 'gastro-cand-db-1', 'psql', '-U', user, '-h', 'localhost', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt'],
        { input: sql, env: process.env, stdio: ['pipe', 'pipe', quiet ? 'pipe' : 'inherit'] }).toString()
}

/** Orden de las migraciones anteriores a esta entrega (orden en que se crearon). */
export const BASE_SQL = ['schema', 'printing', 'realtime', 'whatsapp', 'delivery', 'customers', 'inventory-actor-guard', 'revoke-anon-execute',
    'shift-close', 'chatbot', 'wa-orders', 'bot-pickup', 'card-fee', 'sales-report', 'phone-login', 'product-extras', 'bot-schedule',
    'offline-late-notices', 'branches', 'branch-service', 'web-menu', 'shift-extras', 'hardening', 'food-truck', 'order-edits', 'order-steps', 'customers-admin', 'customers-delete']

export function applySql(names) {
    for (const n of names) {
        process.stdout.write(`  ${n}.sql `)
        psql(readFileSync(join(root, 'supabase', `${n}.sql`), 'utf8'), { user: 'supabase_admin' === n ? n : 'postgres', quiet: true })
        console.log('ok')
    }
}

async function waitFor(check, what) {
    for (let i = 0; i < 60; i++) {
        try { if (await check()) return } catch { /* aún no */ }
        await new Promise((r) => setTimeout(r, 2000))
    }
    throw new Error(`No respondió: ${what}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [cmd, arg] = process.argv.slice(2)
    ensureEnv()
    if (cmd === 'up') {
        compose('up', '-d')
        const env = readEnv()
        await waitFor(async () => (await fetch('http://127.0.0.1:56321/auth/v1/health', { headers: { apikey: env.ANON_KEY } })).ok, 'auth')
        console.log('Arriba: API http://127.0.0.1:56321 · DB 127.0.0.1:56322')
    } else if (cmd === 'migrate') applySql(arg ? arg.split(',') : BASE_SQL)
    else if (cmd === 'reset') { compose('down', '-v'); console.log('Volúmenes de gastro-cand borrados') }
    else if (cmd === 'down') compose('down')
    else if (cmd === 'psql') process.stdout.write(psql(arg))
    else console.log('Uso: node docker/local/env.mjs <up|migrate|reset|down|psql "SQL">')
}
