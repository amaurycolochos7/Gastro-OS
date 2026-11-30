import { Router } from 'express';

const router = Router();

function ready(req, res) {
    const session = req.app.get('sessionManager').getSession(req.params.key);
    if (!session || !session.isConnected) {
        res.status(503).json({ error: 'session_not_ready', code: 'SESSION_NOT_READY' });
        return null;
    }
    return session;
}

// GET /chats/:key?limit=60  -> lista de conversaciones (más recientes primero)
router.get('/:key', async (req, res) => {
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json({ chats: await session.listChats(Number(req.query.limit) || 60) });
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'CHATS_FAILED' });
    }
});

// GET /chats/:key/messages?chat=<id>&limit=60  -> mensajes de una conversación
router.get('/:key/messages', async (req, res) => {
    const chat = String(req.query.chat || '');
    if (!/^[0-9a-zA-Z._-]+@(c\.us|g\.us|lid)$/.test(chat)) return res.status(400).json({ error: 'invalid_chat', code: 'INVALID_CHAT' });
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.chatMessages(chat, Number(req.query.limit) || 60));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'CHATS_FAILED' });
    }
});

const validChat = (v) => /^[0-9a-zA-Z._-]+@(c\.us|g\.us|lid)$/.test(String(v || ''));

// POST /chats/:key/send  Body: { chat, message }
router.post('/:key/send', async (req, res) => {
    const { chat, message } = req.body || {};
    if (!validChat(chat) || !message) return res.status(400).json({ error: 'missing_fields', code: 'MISSING_FIELDS' });
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.sendToChat(chat, String(message).slice(0, 4000)));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'SEND_FAILED' });
    }
});

// POST /chats/:key/send-image  Body: { chat, message?, base64, mimetype?, filename? }
router.post('/:key/send-image', async (req, res) => {
    const { chat, message, base64, mimetype, filename } = req.body || {};
    if (!validChat(chat) || !base64 || typeof base64 !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(base64)) {
        return res.status(400).json({ error: 'missing_fields', code: 'MISSING_FIELDS' });
    }
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.sendImageToChat(chat, message || '', base64, filename || 'imagen.png', mimetype || 'image/png'));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'SEND_FAILED' });
    }
});

// GET /chats/:key/media?chat=<id>&msg=<id>  -> el archivo de un mensaje (foto, nota de voz, video, documento)
router.get('/:key/media', async (req, res) => {
    const chat = String(req.query.chat || '');
    const msg = String(req.query.msg || '');
    if (!validChat(chat) || !msg) return res.status(400).json({ error: 'invalid_chat', code: 'INVALID_CHAT' });
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.downloadMedia(chat, msg));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'MEDIA_FAILED' });
    }
});

// GET /chats/:key/avatar?chat=<id>  -> foto de perfil de la conversación ({ mimetype, base64 } o { none: true })
router.get('/:key/avatar', async (req, res) => {
    const chat = String(req.query.chat || '');
    if (!validChat(chat)) return res.status(400).json({ error: 'invalid_chat', code: 'INVALID_CHAT' });
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.profilePic(chat));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'AVATAR_FAILED' });
    }
});

// POST /chats/:key/delete  Body: { chat, msg, everyone? }
router.post('/:key/delete', async (req, res) => {
    const { chat, msg, everyone } = req.body || {};
    if (!validChat(chat) || !msg) return res.status(400).json({ error: 'missing_fields', code: 'MISSING_FIELDS' });
    const session = ready(req, res);
    if (!session) return;
    try {
        res.json(await session.deleteMessage(chat, msg, !!everyone));
    } catch (err) {
        res.status(500).json({ error: err.message, code: 'DELETE_FAILED' });
    }
});

export default router;
