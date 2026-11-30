import Link from 'next/link'
import type { ReactNode } from 'react'
import { Icon } from './Icon'

/** Contenedor estándar de página (ancho máximo + espaciado). */
export function Page({ children, width = 'default', className }: { children: ReactNode; width?: 'default' | 'narrow' | 'wide'; className?: string }) {
    return <div className={['page', width !== 'default' && `page--${width}`, className].filter(Boolean).join(' ')}>{children}</div>
}

/** Encabezado de página: regreso opcional, título, subtítulo y acciones. */
export function PageHeader({
    title,
    subtitle,
    back,
    actions,
}: {
    title: ReactNode
    subtitle?: ReactNode
    back?: { href: string; label: string }
    actions?: ReactNode
}) {
    return (
        <header className="page-head">
            <div className="page-head__main">
                {back && (
                    <Link href={back.href} className="page-head__back">
                        <Icon name="chevronLeft" size={18} />
                        {back.label}
                    </Link>
                )}
                <h1 className="page-head__title">{title}</h1>
                {subtitle && <p className="page-head__subtitle">{subtitle}</p>}
            </div>
            {actions && <div className="page-head__actions">{actions}</div>}
        </header>
    )
}

export function Section({ title, description, actions, children, id }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
    return (
        <section className="ui-section" aria-labelledby={id}>
            {title && (
                <div className="ui-section-header">
                    <div>
                        <h2 className="ui-section-header__title" id={id}>{title}</h2>
                        {description && <p className="ui-section-header__desc">{description}</p>}
                    </div>
                    {actions}
                </div>
            )}
            {children}
        </section>
    )
}
