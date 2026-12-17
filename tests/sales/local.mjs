// Abre la app contra la base LOCAL de Docker (nunca otra) para probar el turno completo.
//   node tests/sales/local.mjs datos    base nueva con datos ficticios y un turno lleno
//   node tests/sales/local.mjs demo     base nueva con la carta pública de Burger Club (dueño y cajero)
//   node tests/sales/local.mjs          compila y sirve en http://127.0.0.1:3200
import { spawnSync } from 'node:child_process'
import { readEnv } from '../../docker/local/env.mjs'

const run = (command, args, env = process.env) => {
    const r = spawnSync(command, args, { env, stdio: 'inherit', shell: command === 'npx' })
    if (r.status !== 0) process.exit(r.status ?? 1)
}
const node = (...args) => run(process.execPath, args)

if (process.argv[2] === 'datos' || process.argv[2] === 'demo') {
    for (const args of [['reset'], ['up'], ['migrate']]) node('docker/local/env.mjs', ...args)
    node('docker/local/seed.mjs')
    node(process.argv[2] === 'demo' ? 'tests/sales/demo.mjs' : 'tests/sales/scenario.mjs')
} else {
    node('docker/local/env.mjs', 'up')
    const keys = readEnv()
    const env = {
        ...process.env, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:56321',
        NEXT_PUBLIC_SUPABASE_ANON_KEY: keys.ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: keys.SERVICE_ROLE_KEY,
    }
    run('npx', ['next', 'build', '--webpack'], env)
    node('scripts/offline-precache.cjs')
    console.log('\nhttp://127.0.0.1:3200  ·  cajero@demo.test  ·  Demo1234!\n')
    run('npx', ['next', 'start', '-p', '3200', '-H', '127.0.0.1'], env)
}
