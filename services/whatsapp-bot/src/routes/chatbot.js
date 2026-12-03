import { Router } from 'express';
import { SESSION_KEY_RE } from '../auth.js';
import { setChatbotFlags } from '../chatbot.js';

const router = Router();

// PUT /chatbot/flags
// Body: { sessionKeys: string[], inboundUrl: string }
// El panel manda la lista COMPLETA de sesiones con el bot activo y la dirección interna a la que reenviar los mensajes.
router.put('/flags', (req, res) => {
    const { sessionKeys, inboundUrl } = req.body || {};
    if (!Array.isArray(sessionKeys) || sessionKeys.length > 200 || !sessionKeys.every((k) => typeof k === 'string' && SESSION_KEY_RE.test(k))) {
        return res.status(400).json({ error: 'bad_session_keys' });
    }
    if (sessionKeys.length > 0) {
        let ok = false;
        try {
            const u = new URL(String(inboundUrl));
            ok = u.protocol === 'http:' || u.protocol === 'https:';
        } catch { /* se rechaza abajo */ }
        if (!ok) return res.status(400).json({ error: 'bad_inbound_url' });
    }
    res.json({ ok: true, ...setChatbotFlags(sessionKeys, sessionKeys.length ? inboundUrl : '') });
});

export default router;
