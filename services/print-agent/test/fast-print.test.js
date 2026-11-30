// Impresión rápida (PowerShell abierto en modo -Serve), con un PowerShell simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { PowerShellPrintWorker } from '../src/printers.js';

/** PowerShell falso: responde READY al iniciar y RESULT por cada línea recibida. */
function fakeSpawn({ resultFor = () => '0\t', ready = true } = {}) {
    const calls = [];
    const spawnFn = (cmd, args) => {
        const child = new EventEmitter();
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.unref = () => {};
        child.kill = () => { child.emit('close', 0); };
        calls.push({ cmd, args, child, lines: [] });
        const me = calls[calls.length - 1];
        child.stdin.on('data', (d) => {
            for (const line of String(d).split('\n').filter(Boolean)) {
                me.lines.push(line);
                setImmediate(() => child.stdout.write(`RESULT\t${resultFor(line, me.lines.length)}\n`));
            }
        });
        if (ready) setImmediate(() => child.stdout.write('READY\r\n'));
        return child;
    };
    return { spawnFn, calls };
}

test('impresión rápida: varios tickets con UN solo PowerShell, en orden', async () => {
    const { spawnFn, calls } = fakeSpawn();
    const w = new PowerShellPrintWorker({ spawnFn, timeoutMs: 2000 });
    assert.equal(await w.warm(), true);
    await Promise.all([w.print('POS-80', 'C:\\t\\a.bin'), w.print('POS-80', 'C:\\t\\b.bin'), w.print('POS-80', 'C:\\t\\c.bin')]);
    assert.equal(calls.length, 1, 'no debe abrir otro PowerShell');
    assert.deepEqual(calls[0].lines, ['POS-80\tC:\\t\\a.bin', 'POS-80\tC:\\t\\b.bin', 'POS-80\tC:\\t\\c.bin']);
    assert.ok(calls[0].args.includes('-Serve'));
    w.close();
});

test('impresión rápida: el error de la impresora llega con su mensaje', async () => {
    const { spawnFn } = fakeSpawn({ resultFor: () => "2\tNo existe una impresora llamada 'X' en Windows." });
    const w = new PowerShellPrintWorker({ spawnFn, timeoutMs: 2000 });
    await assert.rejects(w.print('X', 'C:\\t.bin'), (e) => /No existe una impresora/.test(e.userMessage) && e.exitCode === 2);
    w.close();
});

test('impresión rápida: si PowerShell se cae, el siguiente ticket abre otro', async () => {
    const { spawnFn, calls } = fakeSpawn();
    const w = new PowerShellPrintWorker({ spawnFn, timeoutMs: 2000 });
    await w.print('POS-80', 'a.bin');
    calls[0].child.emit('close', 1); // se cerró solo
    await w.print('POS-80', 'b.bin');
    assert.equal(calls.length, 2);
    w.close();
});

test('impresión rápida: sin respuesta → error de tiempo y se reabre después', async () => {
    let first = true;
    const { spawnFn, calls } = fakeSpawn({ resultFor: () => '0\t' });
    const slowSpawn = (...a) => {
        const child = spawnFn(...a);
        if (first) { first = false; child.stdin.removeAllListeners('data'); } // nunca contesta
        return child;
    };
    const w = new PowerShellPrintWorker({ spawnFn: slowSpawn, timeoutMs: 150 });
    await assert.rejects(w.print('POS-80', 'a.bin'), (e) => e.code === 'ETIMEDOUT');
    await w.print('POS-80', 'b.bin');
    assert.equal(calls.length, 2);
    w.close();
});

test('impresión rápida: si PowerShell no arranca, avisa para usar el modo normal', async () => {
    const { spawnFn } = fakeSpawn({ ready: false });
    const w = new PowerShellPrintWorker({ spawnFn, timeoutMs: 500, readyTimeoutMs: 100 });
    assert.equal(await w.warm(), false);
    w.close();
});
