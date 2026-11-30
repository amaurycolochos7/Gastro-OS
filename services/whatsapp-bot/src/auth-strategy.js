// Estrategia de autenticación vigilada.
//
// whatsapp-web.js, al recibir el evento LOGOUT de WhatsApp Web, BORRA la carpeta de LocalAuth él mismo
// (LocalAuth.js:56-68, llamado desde Client.js:552) sin preguntar a nadie: ni de qué cliente viene el evento ni si el
// almacenamiento está disponible. Aquí se envuelve ese borrado para poder (1) registrar qué había antes de borrar,
// (2) ignorar el LOGOUT tardío de un cliente VIEJO que no debe tocar el perfil del cliente vigente, y
// (3) no borrar nada si el almacenamiento no está disponible (un volumen ausente no es una desvinculación).
import pkg from 'whatsapp-web.js';
const { LocalAuth } = pkg;

export class GuardedLocalAuth extends LocalAuth {
    /**
     * @param {object} opts opciones de LocalAuth
     * @param {{ beforeLogout?: (dir: string|undefined) => { allow: boolean }, afterLogout?: (dir: string|undefined) => void }} hooks
     */
    constructor(opts, hooks = {}) {
        super(opts);
        this.hooks = hooks;
    }

    async logout() {
        const decision = this.hooks.beforeLogout ? this.hooks.beforeLogout(this.userDataDir) : { allow: true };
        if (decision && decision.allow === false) return; // no se borra: evento tardío de un cliente viejo, o almacenamiento no disponible
        await super.logout();
        try { this.hooks.afterLogout?.(this.userDataDir); } catch { /* el diario nunca debe tumbar nada */ }
    }
}
