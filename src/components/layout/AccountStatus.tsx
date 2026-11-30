import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/components/ui/Icon'

/**
 * Plantilla única para los estados de cuenta (eliminada, suspendida, plan vencido,
 * verificar correo…). Sustituye los estilos en línea y el styled-jsx de cada página.
 */
export function AccountStatus({
    icon,
    tone = 'neutral',
    title,
    business,
    children,
    actions,
    note,
    wide,
}: {
    icon: IconName
    tone?: 'neutral' | 'danger' | 'warning' | 'accent'
    title: ReactNode
    business?: ReactNode
    children?: ReactNode
    actions?: ReactNode
    note?: ReactNode
    /** Contenido ancho debajo de la tarjeta (p. ej. planes). */
    wide?: ReactNode
}) {
    return (
        <main className="account-status">
            <div className={`account-status__inner${wide ? ' account-status__inner--wide' : ''}`}>
                <div className="account-status__card">
                    <div className={`account-status__icon${tone !== 'neutral' ? ` account-status__icon--${tone}` : ''}`} aria-hidden="true">
                        <Icon name={icon} size={28} />
                    </div>
                    <h1 className="account-status__title">{title}</h1>
                    {business && <p className="account-status__business">{business}</p>}
                    {children && <div className="account-status__text">{children}</div>}
                    {actions && <div className="account-status__actions">{actions}</div>}
                    {note && <p className="account-status__note">{note}</p>}
                </div>
                {wide}
            </div>
        </main>
    )
}
