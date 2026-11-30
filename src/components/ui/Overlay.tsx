'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './Icon'
import { Button, type ButtonVariant } from './Button'

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

let openCount = 0

/**
 * Lógica común de capas: portal, foco atrapado, Esc, restauración de foco y
 * bloqueo del scroll del fondo. Sin <dialog> nativo (Safari 12 no lo soporta).
 */
function useOverlay(open: boolean, onClose: (() => void) | undefined, dismissable: boolean) {
    const panelRef = useRef<HTMLDivElement>(null)
    const onCloseRef = useRef(onClose)
    useEffect(() => { onCloseRef.current = onClose })

    useEffect(() => {
        if (!open) return
        const previous = document.activeElement as HTMLElement | null
        openCount++
        document.body.classList.add('ui-scroll-locked')

        // Foco inicial: el primer elemento con [data-autofocus] o el primer control.
        const t = window.setTimeout(() => {
            const panel = panelRef.current
            if (!panel) return
            const preferred = panel.querySelector<HTMLElement>('[data-autofocus]')
            const first = preferred || panel.querySelector<HTMLElement>(FOCUSABLE)
            ;(first || panel).focus()
        }, 30)

        const onKey = (e: KeyboardEvent) => {
            const panel = panelRef.current
            if (!panel) return
            if (e.key === 'Escape' && dismissable) {
                e.stopPropagation()
                onCloseRef.current?.()
                return
            }
            if (e.key !== 'Tab') return
            const items = Array.prototype.slice.call(panel.querySelectorAll<HTMLElement>(FOCUSABLE)) as HTMLElement[]
            if (items.length === 0) { e.preventDefault(); return }
            const first = items[0], last = items[items.length - 1]
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
        }
        document.addEventListener('keydown', onKey, true)
        return () => {
            window.clearTimeout(t)
            document.removeEventListener('keydown', onKey, true)
            openCount = Math.max(0, openCount - 1)
            if (openCount === 0) document.body.classList.remove('ui-scroll-locked')
            if (previous && typeof previous.focus === 'function') previous.focus()
        }
    }, [open, dismissable])

    return panelRef
}

function usePortalReady() {
    const [ready, setReady] = useState(false)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    useEffect(() => { setReady(true) }, [])
    return ready
}

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl'

/**
 * Modal / Dialog. En ≤768 px se presenta como hoja inferior (`sheet`).
 * `dismissable={false}` para operaciones en curso (no cierra con Esc ni fondo).
 */
export function Modal({
    open,
    onClose,
    title,
    description,
    size = 'md',
    children,
    footer,
    footerStretch,
    dismissable = true,
    hideClose,
    sheet = true,
    critical,
    className,
    labelledBy,
}: {
    open: boolean
    onClose?: () => void
    title?: ReactNode
    description?: ReactNode
    size?: ModalSize
    children?: ReactNode
    footer?: ReactNode
    footerStretch?: boolean
    dismissable?: boolean
    hideClose?: boolean
    sheet?: boolean
    critical?: boolean
    className?: string
    labelledBy?: string
}) {
    const ready = usePortalReady()
    const titleId = useId()
    const panelRef = useOverlay(open, onClose, dismissable)
    if (!open || !ready) return null
    return createPortal(
        <div
            className={['ui-overlay', sheet && 'ui-overlay--sheet', critical && 'ui-overlay--critical'].filter(Boolean).join(' ')}
            onMouseDown={(e) => { if (e.target === e.currentTarget && dismissable) onClose?.() }}
        >
            <div
                ref={panelRef}
                className={['ui-dialog', `ui-dialog--${size}`, className].filter(Boolean).join(' ')}
                role="dialog"
                aria-modal="true"
                aria-labelledby={labelledBy || (title ? titleId : undefined)}
                tabIndex={-1}
            >
                {(title || (!hideClose && onClose)) && (
                    <div className="ui-dialog__header">
                        <div className="ui-dialog__titles">
                            {title && <h2 className="ui-dialog__title" id={titleId}>{title}</h2>}
                            {description && <p className="ui-dialog__description">{description}</p>}
                        </div>
                        {!hideClose && onClose && dismissable && (
                            <button type="button" className="ui-dialog__close" onClick={onClose} aria-label="Cerrar">
                                <Icon name="x" size={18} />
                            </button>
                        )}
                    </div>
                )}
                <div className="ui-dialog__body">{children}</div>
                {footer && <div className={['ui-dialog__footer', footerStretch && 'ui-dialog__footer--stretch'].filter(Boolean).join(' ')}>{footer}</div>}
            </div>
        </div>,
        document.body,
    )
}

export type AlertTone = 'accent' | 'danger' | 'warning' | 'success'

const TONE_ICON: Record<AlertTone, IconName> = { accent: 'info', danger: 'alert', warning: 'alert', success: 'checkCircle' }

/** Decisiones y operaciones críticas: título, explicación y 1–2 acciones. */
export function AlertDialog({
    open,
    title,
    message,
    tone = 'accent',
    confirmText = 'Aceptar',
    cancelText,
    confirmVariant,
    onConfirm,
    onCancel,
    loading,
    children,
}: {
    open: boolean
    title: ReactNode
    message?: ReactNode
    tone?: AlertTone
    confirmText?: string
    cancelText?: string
    confirmVariant?: ButtonVariant
    onConfirm: () => void
    onCancel?: () => void
    loading?: boolean
    children?: ReactNode
}) {
    const ready = usePortalReady()
    const titleId = useId()
    // Con onCancel hay botón "Cancelar" y Esc cancela; sin él (aviso informativo) Esc equivale a Aceptar.
    const cancelLabel = onCancel ? (cancelText || 'Cancelar') : undefined
    const dismiss = onCancel || onConfirm
    const panelRef = useOverlay(open, loading ? undefined : dismiss, !loading)
    if (!open || !ready) return null
    const variant = confirmVariant || (tone === 'danger' ? 'danger' : 'primary')
    return createPortal(
        <div className="ui-overlay ui-overlay--critical">
            <div ref={panelRef} className="ui-dialog ui-alert-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
                <div className="ui-dialog__header">
                    <div className={`ui-alert-dialog__icon ui-alert-dialog__icon--${tone}`}>
                        <Icon name={TONE_ICON[tone]} size={24} />
                    </div>
                    <h2 className="ui-dialog__title" id={titleId}>{title}</h2>
                    {message && <p className="ui-dialog__description">{message}</p>}
                </div>
                {children && <div className="ui-dialog__body">{children}</div>}
                <div className="ui-dialog__footer">
                    {cancelLabel && (
                        <Button variant="secondary" size="lg" onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
                    )}
                    <Button variant={variant} size="lg" onClick={onConfirm} loading={loading} data-autofocus={tone !== 'danger' ? true : undefined}>
                        {confirmText}
                    </Button>
                </div>
            </div>
        </div>,
        document.body,
    )
}

/** Panel lateral derecho (detalles extensos: negocio en admin, orden, registro). */
export function Drawer({
    open,
    onClose,
    title,
    description,
    children,
    footer,
    wide,
    headerExtra,
}: {
    open: boolean
    onClose: () => void
    title: ReactNode
    description?: ReactNode
    children: ReactNode
    footer?: ReactNode
    wide?: boolean
    headerExtra?: ReactNode
}) {
    const ready = usePortalReady()
    const titleId = useId()
    const panelRef = useOverlay(open, onClose, true)
    if (!open || !ready) return null
    return createPortal(
        <div className="ui-overlay ui-overlay--drawer" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
            <div ref={panelRef} className={['ui-drawer', wide && 'ui-drawer--wide'].filter(Boolean).join(' ')} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
                <div className="ui-dialog__header">
                    <div className="ui-dialog__titles">
                        <h2 className="ui-dialog__title" id={titleId}>{title}</h2>
                        {description && <p className="ui-dialog__description">{description}</p>}
                    </div>
                    <button type="button" className="ui-dialog__close" onClick={onClose} aria-label="Cerrar">
                        <Icon name="x" size={18} />
                    </button>
                </div>
                {headerExtra}
                <div className="ui-dialog__body">{children}</div>
                {footer && <div className="ui-dialog__footer">{footer}</div>}
            </div>
        </div>,
        document.body,
    )
}
