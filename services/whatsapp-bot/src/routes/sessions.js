import { Router } from 'express';
import QRCode from 'qrcode';
import { pairingNumber } from '../wa-phone.js';

const router = Router();

// GET /sessions - sesiones en memoria
router.get('/', (req, res) => {
    res.json(req.app.get('sessionManager').getAllSessions());
});

// GET /sessions/disk - lo que hay en disco y lo que corre: { key, bytes, pending, mtimeMs, running, connected }
router.get('/disk', (req, res) => {
    res.json({ sessions: req.app.get('sessionManager').listDisk() });
});

// GET /sessions/:key/status
router.get('/:key/status', (req, res) => {
    const session = req.app.get('sessionManager').getSession(req.params.key);
    if (!session) {
        return res.json({
            exists: false, isConnected: false, initializing: false,
            phoneNumber: null, hasQr: false, lastReadyAt: null, lastError: null,
        });
    }
    res.json({
        exists: true,
        isConnected: session.isConnected,
        initializing: session.initializing,
        phoneNumber: session.phoneNumber,
        pushname: session.pushname || null,
        platform: session.platform || 'Web',
        hasQr: !!session.lastQr,
        // Vincular con código: 'ready' ya hay código, 'waiting' se está preparando, null no se pidió. pairError: por qué no se dio.
        pairing: session.pairing?.code ? 'ready' : session.pairPhone ? 'waiting' : null,
        pairError: session.pairError || null,
        lastReadyAt: session.lastReadyAt || null,
        lastError: session.lastError || null,
        // Último cierre de sesión que WhatsApp mandó (LOGOUT): sirve para avisar en el panel sin depender de WhatsApp.
        lastLogoutAt: session.lastLogoutAt || null,
        generation: session.generation || null,
    });
});

// GET /sessions/:key/qr - el QR como PNG en dataURL y, si se está vinculando con código, el código vigente (con solo los
// últimos 4 dígitos del número). En modo código no hay QR (qr: null). Nunca se guarda: vive en memoria.
// GET /sessions/:key/check-number?phone=52XXXXXXXXXX → { registered } — ¿ese número tiene WhatsApp? (no envía nada)
router.get('/:key/check-number', async (req, res) => {
    const session = req.app.get('sessionManager').getSession(req.params.key);
    if (!session || !session.isConnected) return res.status(503).json({ error: 'session_not_ready', code: 'SESSION_NOT_READY' });
    const phone = String(req.query.phone || '').replace(/\D/g, '');
    if (!/^\d{8,15}$/.test(phone)) return res.status(400).json({ error: 'Número inválido', code: 'BAD_PHONE' });
    try {
        res.json(await session.checkNumber(phone));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'CHECK_FAILED' });
    }
});

router.get('/:key/qr', async (req, res) => {
    const session = req.app.get('sessionManager').getSession(req.params.key);
    const qrString = session?.lastQr || null;
    const p = session?.pairing;
    if (!qrString && !p?.code) {
        return res.status(404).json({ qr: null, isConnected: session?.isConnected || false, error: 'no_qr_available' });
    }
    try {
        const qrImage = qrString ? await QRCode.toDataURL(qrString, { width: 300, margin: 2 }) : null;
        res.json({ qr: qrImage, isConnected: false, code: p?.code || null, codePhone: p?.code ? p.phone.slice(-4) : null });
    } catch (err) {
        res.status(500).json({ error: 'error_generating_qr', message: err.message });
    }
});

// POST /sessions/:key/start - arranque sin esperar (202)
router.post('/:key/start', (req, res) => {
    const { key } = req.params;
    try {
        if (req.app.get('sessionManager').atCapacity(key)) {
            return res.status(503).json({ error: 'session_limit', message: 'El servidor ya tiene el máximo de números de WhatsApp conectados.' });
        }
        req.app.get('sessionManager').startSession(key).catch(err => {
            console.error(`Background session start failed for ${key}:`, err.message);
        });
        res.status(202).json({ success: true, message: 'session_starting', sessionKey: key });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /sessions/:key/pair  Body: { phone }  -> vincular con código (la única forma que ofrece el panel).
// WhatsApp Web se (re)abre EN MODO CÓDIGO para ese número (no se pide el código encima del modo QR: no funciona) y responde
// 202 { starting: true }; el código llega por el estado / GET qr en unos segundos. Si ya hay código vigente para ese número, lo da.
// Si el número ya estaba vinculado (sesión guardada), simplemente se conecta. Máximo 5 números distintos por sesión cada 10 min,
// para que nadie use el panel para mandar avisos de vinculación a números ajenos.
const pairAsks = new Map(); // key -> { since, phones:Set }
router.post('/:key/pair', async (req, res) => {
    const manager = req.app.get('sessionManager');
    const { key } = req.params;
    const phone = pairingNumber(req.body?.phone); // México: 521 + 10 (como lo identifica WhatsApp), ver wa-phone.js
    if (!/^\d{8,15}$/.test(phone)) return res.status(400).json({ error: 'Número inválido', code: 'BAD_PHONE' });
    const session = manager.getSession(key);
    try {
        if (session?.isConnected) return res.status(409).json({ error: 'already_connected', code: 'ALREADY_CONNECTED' });
        const same = session && session.pairPhone === phone && !session._qrExpired && !session.lastError;
        if (same && session.pairing?.code) return res.json({ code: session.pairing.code });
        if (same) return res.status(202).json({ starting: true }); // ya se está preparando el código para ese número
        if (session?.initializing) return res.status(409).json({ error: 'not_ready', code: 'NOT_READY' });
        const now = Date.now();
        let a = pairAsks.get(key);
        if (!a || now - a.since > 600_000) pairAsks.set(key, (a = { since: now, phones: new Set() }));
        if (!a.phones.has(phone) && a.phones.size >= 5) return res.status(409).json({ error: 'too_many', code: 'TOO_MANY' });
        if (manager.atCapacity(key)) return res.status(409).json({ error: 'session_limit', code: 'SESSION_LIMIT' }); // 409 y no 503: el panel lo lee como «tope», no como «bot caído»
        a.phones.add(phone);
        manager.startSession(key, { pairPhone: phone }).catch((err) => console.error(`Background start (pair) failed for ${key}:`, err.message));
        res.status(202).json({ starting: true });
    } catch (err) {
        console.error(`Pairing failed for ${key}:`, err.message);
        res.status(500).json({ error: err.message, code: 'PAIR_FAILED' });
    }
});

// POST /sessions/:key/logout - cierre real + borra LocalAuth
router.post('/:key/logout', async (req, res) => {
    try {
        res.json({ success: await req.app.get('sessionManager').logoutSession(req.params.key) });
    } catch (err) {
        console.error(`Logout failed for ${req.params.key}:`, err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /sessions/:key/pause - cierra el navegador, conserva LocalAuth
router.post('/:key/pause', async (req, res) => {
    try {
        res.json({ success: await req.app.get('sessionManager').pauseSession(req.params.key) });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// POST /sessions/:key/resume - reanuda desde LocalAuth
router.post('/:key/resume', (req, res) => {
    const { key } = req.params;
    try {
        req.app.get('sessionManager').resumeSession(key).catch(err => {
            console.error(`Background resume failed for ${key}:`, err.message);
        });
        res.status(202).json({ success: true, message: 'session_resuming', sessionKey: key });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

export default router;
