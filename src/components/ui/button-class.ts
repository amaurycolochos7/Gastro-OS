/** Clases del botón: módulo sin 'use client' para que también lo usen componentes de servidor. */
export type ButtonVariant = 'primary' | 'secondary' | 'tinted' | 'plain' | 'danger' | 'danger-tinted' | 'success' | 'neutral'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl'

export function buttonClass({
    variant = 'neutral',
    size = 'md',
    block,
    round,
    icon,
    loading,
    className,
}: { variant?: ButtonVariant; size?: ButtonSize; block?: boolean; round?: boolean; icon?: boolean; loading?: boolean; className?: string } = {}) {
    return [
        'ui-btn',
        variant !== 'neutral' && `ui-btn--${variant}`,
        size !== 'md' && `ui-btn--${size}`,
        block && 'ui-btn--block',
        round && 'ui-btn--round',
        icon && 'ui-btn--icon',
        loading && 'is-loading',
        className,
    ].filter(Boolean).join(' ')
}
