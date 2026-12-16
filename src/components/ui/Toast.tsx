'use client'

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

export type ToastTone = 'success' | 'error' | 'warning' | 'info'

type ToastItem = { id: number; message: ReactNode; tone: ToastTone; action?: { label: string; onClick: () => void } }

type ToastApi = {
    show: (message: ReactNode, opts?: { tone?: ToastTone; duration?: number; action?: { label: string; onClick: () => void } }) => void
    success: (message: ReactNode) => void
    error: (message: ReactNode, action?: { label: string; onClick: () => void }) => void
    info: (message: ReactNode) => void
    warning: (message: ReactNode) => void
}

const ToastContext = createContext<ToastApi | null>(null)

const ICON: Record<ToastTone, IconName> = { success: 'checkCircle', error: 'alertCircle', warning: 'alert', info: 'info' }

/**
 * Notificaciones breves: solo errores y advertencias. Los errores duran más y pueden ofrecer "Reintentar".
 * Región `aria-live` para lectores de pantalla.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
    const [items, setItems] = useState<ToastItem[]>([])
    const seq = useRef(0)

    const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), [])

    const show = useCallback<ToastApi['show']>((message, opts = {}) => {
        const tone = opts.tone || 'info'
        // Solo se avisa lo que requiere atención (errores y advertencias). Las confirmaciones
        // ("Cuenta abierta", "Orden cancelada"…) ya se ven en la pantalla y estorbaban abajo.
        if ((tone === 'success' || tone === 'info') && !opts.action) return
        const id = ++seq.current
        setItems((l) => [...l.slice(-2), { id, message, tone, action: opts.action }])
        const ms = opts.duration ?? (tone === 'error' ? 6000 : tone === 'warning' ? 5000 : 3200)
        window.setTimeout(() => dismiss(id), ms)
    }, [dismiss])

    const api = useMemo<ToastApi>(() => ({
        show,
        success: (m) => show(m, { tone: 'success' }),
        error: (m, action) => show(m, { tone: 'error', action }),
        info: (m) => show(m, { tone: 'info' }),
        warning: (m) => show(m, { tone: 'warning' }),
    }), [show])

    return (
        <ToastContext.Provider value={api}>
            {children}
            <div className="ui-toast-region" role="status" aria-live="polite" aria-atomic="false">
                {items.map((t) => (
                    <div key={t.id} className={`ui-toast ui-toast--${t.tone}`}>
                        <span className="ui-toast__icon"><Icon name={ICON[t.tone]} size={20} /></span>
                        <span className="ui-toast__message">{t.message}</span>
                        {t.action && (
                            <button type="button" className="ui-toast__action" onClick={() => { t.action!.onClick(); dismiss(t.id) }}>
                                {t.action.label}
                            </button>
                        )}
                        <button type="button" className="ui-toast__close" aria-label="Cerrar aviso" onClick={() => dismiss(t.id)}>
                            <Icon name="x" size={16} />
                        </button>
                    </div>
                ))}
            </div>
        </ToastContext.Provider>
    )
}

export function useToast(): ToastApi {
    const ctx = useContext(ToastContext)
    if (ctx) return ctx
    // Fuera del proveedor (no debería pasar): no rompe, solo registra en consola.
    const noop = (m: ReactNode) => { if (typeof console !== 'undefined') console.info('[toast]', m) }
    return { show: noop, success: noop, error: noop, info: noop, warning: noop }
}
