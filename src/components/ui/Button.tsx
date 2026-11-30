'use client'

import Link from 'next/link'
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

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

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: ButtonVariant
    size?: ButtonSize
    block?: boolean
    round?: boolean
    /** Muestra un spinner y bloquea el botón: evita envíos duplicados. */
    loading?: boolean
    leadingIcon?: IconName
    trailingIcon?: IconName
    children?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    { variant, size, block, round, loading, leadingIcon, trailingIcon, className, children, disabled, type = 'button', ...rest },
    ref,
) {
    const iconSize = size === 'sm' ? 16 : 20
    return (
        <button
            ref={ref}
            type={type}
            className={buttonClass({ variant, size, block, round, loading, className })}
            disabled={disabled || loading}
            aria-busy={loading || undefined}
            {...rest}
        >
            {leadingIcon && <Icon name={leadingIcon} size={iconSize} />}
            {children}
            {trailingIcon && <Icon name={trailingIcon} size={iconSize} />}
            {loading && <span className="ui-spinner ui-btn__spinner" aria-hidden="true" />}
        </button>
    )
})

/** Botón solo con icono: `label` es obligatorio (nombre accesible + tooltip). */
export const IconButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'children' | 'leadingIcon' | 'trailingIcon'> & { icon: IconName; label: string }>(
    function IconButton({ icon, label, variant, size, round = true, className, type = 'button', ...rest }, ref) {
        return (
            <button
                ref={ref}
                type={type}
                aria-label={label}
                title={label}
                className={buttonClass({ variant, size, round, icon: true, className })}
                {...rest}
            >
                <Icon name={icon} size={size === 'sm' ? 16 : size === 'lg' || size === 'xl' ? 24 : 20} />
            </button>
        )
    },
)

/** Enlace con aspecto de botón (navegación, no acciones). */
export function ButtonLink({
    href,
    variant,
    size,
    block,
    leadingIcon,
    trailingIcon,
    className,
    children,
    ...rest
}: { href: string; variant?: ButtonVariant; size?: ButtonSize; block?: boolean; leadingIcon?: IconName; trailingIcon?: IconName; className?: string; children: ReactNode } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
    const iconSize = size === 'sm' ? 16 : 20
    return (
        <Link href={href} className={buttonClass({ variant, size, block, className })} {...rest}>
            {leadingIcon && <Icon name={leadingIcon} size={iconSize} />}
            {children}
            {trailingIcon && <Icon name={trailingIcon} size={iconSize} />}
        </Link>
    )
}

export function ButtonGroup({ align = 'start', stretch, children, className }: { align?: 'start' | 'end'; stretch?: boolean; children: ReactNode; className?: string }) {
    const cls = stretch ? 'ui-btn-group--stretch' : align === 'end' ? 'ui-btn-group--end' : 'ui-btn-group'
    return <div className={[cls, className].filter(Boolean).join(' ')}>{children}</div>
}
