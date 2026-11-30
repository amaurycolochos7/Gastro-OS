import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

export function Spinner({ size = 'md', label }: { size?: 'md' | 'lg'; label?: string }) {
    return <span className={['ui-spinner', size === 'lg' && 'ui-spinner--lg'].filter(Boolean).join(' ')} role={label ? 'status' : undefined} aria-label={label} />
}

export function LoadingState({ label = 'Cargando…', inline }: { label?: string; inline?: boolean }) {
    return (
        <div className={['ui-loading', inline && 'ui-loading--inline'].filter(Boolean).join(' ')} role="status" aria-live="polite">
            <Spinner size={inline ? 'md' : 'lg'} />
            <span>{label}</span>
        </div>
    )
}

export function Skeleton({ variant = 'text', width, height, className }: { variant?: 'text' | 'title' | 'block'; width?: number | string; height?: number | string; className?: string }) {
    return <span className={['ui-skeleton', `ui-skeleton--${variant}`, className].filter(Boolean).join(' ')} style={{ width, height }} aria-hidden="true" />
}

export function EmptyState({
    icon = 'package',
    title,
    description,
    actions,
    compact,
}: {
    icon?: IconName
    title: ReactNode
    description?: ReactNode
    actions?: ReactNode
    compact?: boolean
}) {
    return (
        <div className={['ui-state', compact && 'ui-state--compact'].filter(Boolean).join(' ')}>
            <div className="ui-state__icon"><Icon name={icon} size={40} strokeWidth={1.5} /></div>
            <div className="ui-state__title">{title}</div>
            {description && <p className="ui-state__description">{description}</p>}
            {actions && <div className="ui-state__actions">{actions}</div>}
        </div>
    )
}

export function ErrorState({
    title = 'No se pudo cargar la información',
    description = 'Revisa tu conexión e inténtalo de nuevo.',
    onRetry,
    actions,
    compact,
}: {
    title?: ReactNode
    description?: ReactNode
    onRetry?: () => void
    actions?: ReactNode
    compact?: boolean
}) {
    return (
        <div className={['ui-state ui-state--error', compact && 'ui-state--compact'].filter(Boolean).join(' ')} role="alert">
            <div className="ui-state__icon"><Icon name="alertCircle" size={40} strokeWidth={1.5} /></div>
            <div className="ui-state__title">{title}</div>
            {description && <p className="ui-state__description">{description}</p>}
            {(onRetry || actions) && (
                <div className="ui-state__actions">
                    {onRetry && (
                        <button type="button" className="ui-btn ui-btn--primary" onClick={onRetry}>
                            <Icon name="refresh" size={18} /> Reintentar
                        </button>
                    )}
                    {actions}
                </div>
            )}
        </div>
    )
}

export type InlineTone = 'info' | 'danger' | 'warning' | 'success' | 'neutral'
const INLINE_ICON: Record<InlineTone, IconName> = { info: 'info', danger: 'alertCircle', warning: 'alert', success: 'checkCircle', neutral: 'info' }

export function InlineAlert({ tone = 'info', title, children, action }: { tone?: InlineTone; title?: ReactNode; children?: ReactNode; action?: ReactNode }) {
    return (
        <div className={['ui-inline-alert', tone !== 'info' && `ui-inline-alert--${tone}`].filter(Boolean).join(' ')} role={tone === 'danger' ? 'alert' : 'status'}>
            <span className="ui-inline-alert__icon"><Icon name={INLINE_ICON[tone]} size={18} /></span>
            <div className="ui-inline-alert__body">
                {title && <div className="ui-inline-alert__title">{title}</div>}
                {children}
            </div>
            {action}
        </div>
    )
}

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'outline'

export function Badge({ tone = 'neutral', dot, children, className }: { tone?: BadgeTone; dot?: boolean; children: ReactNode; className?: string }) {
    return (
        <span className={['ui-badge', tone !== 'neutral' && `ui-badge--${tone}`, className].filter(Boolean).join(' ')}>
            {dot && <span className="ui-badge__dot" aria-hidden="true" />}
            {children}
        </span>
    )
}

export type StatusTone = 'ok' | 'warn' | 'error' | 'info' | 'neutral'

/** Estado con punto + texto (nunca solo color). */
export function StatusIndicator({ tone = 'neutral', label, pulse }: { tone?: StatusTone; label: ReactNode; pulse?: boolean }) {
    return (
        <span className={['ui-status', tone !== 'neutral' && `ui-status--${tone}`, pulse && 'ui-status--pulse'].filter(Boolean).join(' ')}>
            <span className="ui-status__dot" aria-hidden="true" />
            <span>{label}</span>
        </span>
    )
}

/** `usage`: colorea en ámbar (≥80 %) y rojo (100 %) — para cupos/límites. Las participaciones usan el acento. */
export function ProgressBar({ value, max, label, usage }: { value: number; max: number; label: string; usage?: boolean }) {
    const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
    const tone = !usage ? '' : pct >= 100 ? 'danger' : pct >= 80 ? 'warning' : ''
    return (
        <div className={['ui-progress', tone && `ui-progress--${tone}`].filter(Boolean).join(' ')} role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
            <div className="ui-progress__bar" style={{ width: `${pct}%` }} />
        </div>
    )
}

export function Steps({ steps, current }: { steps: string[]; current: number }) {
    return (
        <ol className="ui-steps" aria-label="Progreso">
            {steps.map((s, i) => {
                const n = i + 1
                const state = n < current ? 'is-done' : n === current ? 'is-active' : ''
                return (
                    <li key={s} style={{ display: 'contents' }}>
                        {i > 0 && <span className={['ui-steps__line', n <= current && 'is-done'].filter(Boolean).join(' ')} aria-hidden="true" />}
                        <span className={['ui-steps__item', state].filter(Boolean).join(' ')} aria-current={n === current ? 'step' : undefined}>
                            <span className="ui-steps__num">{n < current ? <Icon name="check" size={16} strokeWidth={2.5} /> : n}</span>
                            <span>{s}</span>
                        </span>
                    </li>
                )
            })}
        </ol>
    )
}
