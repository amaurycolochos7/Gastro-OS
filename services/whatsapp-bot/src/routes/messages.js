import { Router } from 'express';
import { SESSION_KEY_RE } from '../auth.js';

const router = Router();

const sessionNotReady = (res) => res.status(503).json({ error: 'session_not_ready', code: 'SESSION_NOT_READY' });

function ready(req, res) {
    const { sessionKey } = req.body || {};
    const session = req.app.get('sessionManager').getSession(sessionKey);
    if (!session || !session.isConnected) {
        sessionNotReady(res);
        return null;
    }
    return session;
}

// POST /messages/send
// Body: { sessionKey, phone, message }
router.post('/send', async (req, res) => {
    const { sessionKey, phone, message } = req.body || {};
    if (sessionKey !== undefined && !SESSION_KEY_RE.test(String(sessionKey))) return res.status(400).json({ error: 'bad_session_key' });
    if (!sessionKey || !phone || !message) {
        return res.status(400).json({ error: 'missing_fields', code: 'MISSING_FIELDS', required: ['sessionKey', 'phone', 'message'] });
    }
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.sendMessage(phone, message));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'SEND_FAILED' });
    }
});

// POST /messages/typing
// Body: { sessionKey, phone }   → «escribiendo…» en el chat (lo usa el bot conversacional)
router.post('/typing', async (req, res) => {
    const { sessionKey, phone } = req.body || {};
    if (sessionKey !== undefined && !SESSION_KEY_RE.test(String(sessionKey))) return res.status(400).json({ error: 'bad_session_key' });
    if (!sessionKey || !phone) return res.status(400).json({ error: 'missing_fields', code: 'MISSING_FIELDS', required: ['sessionKey', 'phone'] });
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.sendTyping(phone));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'TYPING_FAILED' });
    }
});

// POST /messages/send-image
// Body: { sessionKey, phone, message, base64, mimetype?, filename? }
router.post('/send-image', async (req, res) => {
    const { sessionKey, phone, message, base64, mimetype, filename } = req.body || {};
    if (sessionKey !== undefined && !SESSION_KEY_RE.test(String(sessionKey))) return res.status(400).json({ error: 'bad_session_key' });
    if (!sessionKey || !phone || !base64) {
        return res.status(400).json({ error: 'missing_fields', code: 'MISSING_FIELDS', required: ['sessionKey', 'phone', 'base64'] });
    }
    if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) {
        return res.status(400).json({ error: 'invalid_base64', code: 'INVALID_BASE64' });
    }
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.sendImage(phone, message || '', base64, filename || 'imagen.png', mimetype || 'image/png'));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'SEND_FAILED' });
    }
});

export default router;
