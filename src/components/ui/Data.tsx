import Link from 'next/link'
import type { ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

export function Card({ children, pad = true, padLg, flat, className, as: Tag = 'div', ...rest }: {
    children: ReactNode
    pad?: boolean
    padLg?: boolean
    flat?: boolean
    className?: string
    as?: 'div' | 'section' | 'article'
} & React.HTMLAttributes<HTMLElement>) {
    return (
        <Tag className={['ui-card', pad && !padLg && 'ui-card--pad', padLg && 'ui-card--pad-lg', flat && 'ui-card--flat', className].filter(Boolean).join(' ')} {...rest}>
            {children}
        </Tag>
    )
}

export function CardHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
    return (
        <div className="ui-card__header">
            <h3 className="ui-card__title">{title}</h3>
            {actions}
        </div>
    )
}

/** Indicador. Si recibe `href`, conduce a su módulo (solo pasarlo si el rol tiene permiso). */
export function StatCard({ label, value, hint, href, icon }: { label: ReactNode; value: ReactNode; hint?: ReactNode; href?: string; icon?: IconName }) {
    const inner = (
        <>
            <span className="ui-stat__label">
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {icon && <Icon name={icon} size={16} />}
                    {label}
                </span>
                {href && <span className="ui-stat__chevron"><Icon name="chevronRight" size={16} /></span>}
            </span>
            <span className="ui-stat__value">{value}</span>
            {hint && <span className="ui-stat__hint">{hint}</span>}
        </>
    )
    return href ? <Link href={href} className="ui-stat">{inner}</Link> : <div className="ui-stat">{inner}</div>
}

export function SectionHeader({ title, description, actions, caps, id }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; caps?: boolean; id?: string }) {
    return (
        <div className={['ui-section-header', caps && 'ui-section-header--caps'].filter(Boolean).join(' ')}>
            <div>
                <h2 className="ui-section-header__title" id={id}>{title}</h2>
                {description && <p className="ui-section-header__desc">{description}</p>}
            </div>
            {actions}
        </div>
    )
}

/** Grupo de filas estilo Ajustes. */
export function ListGroup({ children, footer, className }: { children: ReactNode; footer?: ReactNode; className?: string }) {
    return (
        <div className={className}>
            <div className="ui-list">{children}</div>
            {footer && <p className="ui-list__footer">{footer}</p>}
        </div>
    )
}

export function ListRow({
    title,
    subtitle,
    icon,
    leading,
    trailing,
    value,
    href,
    onClick,
    chevron,
    className,
}: {
    title: ReactNode
    subtitle?: ReactNode
    icon?: IconName
    leading?: ReactNode
    trailing?: ReactNode
    value?: ReactNode
    href?: string
    onClick?: () => void
    chevron?: boolean
    className?: string
}) {
    const content = (
        <>
            {(icon || leading) && <span className="ui-row__icon">{leading || (icon && <Icon name={icon} size={20} />)}</span>}
            <span className="ui-row__main">
                <span className="ui-row__title" style={{ display: 'block' }}>{title}</span>
                {subtitle && <span className="ui-row__subtitle" style={{ display: 'block' }}>{subtitle}</span>}
            </span>
            {(trailing || value || chevron) && (
                <span className="ui-row__trailing">
                    {value !== undefined && <span className="ui-row__value">{value}</span>}
                    {trailing}
                    {chevron && <Icon name="chevronRight" size={16} />}
                </span>
            )}
        </>
    )
    const cls = ['ui-row', className].filter(Boolean).join(' ')
    if (href) return <Link href={href} className={cls}>{content}</Link>
    if (onClick) return <button type="button" className={cls} onClick={onClick}>{content}</button>
    return <div className={cls}>{content}</div>
}

export type Column<T> = {
    key: string
    header: ReactNode
    render: (row: T) => ReactNode
    numeric?: boolean
    muted?: boolean
    width?: number | string
}

/**
 * Tabla en escritorio + lista en ≤768 px (`renderMobile`). El desplazamiento
 * horizontal, si hace falta, queda contenido dentro de la tabla.
 */
export function DataTable<T>({
    columns,
    rows,
    rowKey,
    onRowClick,
    renderMobile,
    empty,
    footer,
    caption,
}: {
    columns: Column<T>[]
    rows: T[]
    rowKey: (row: T) => string
    onRowClick?: (row: T) => void
    renderMobile?: (row: T) => ReactNode
    empty?: ReactNode
    footer?: ReactNode
    caption?: string
}) {
    return (
        <div className={['ui-table-wrap', renderMobile && 'ui-table-wrap--responsive'].filter(Boolean).join(' ')}>
            {rows.length === 0 && empty ? empty : (
                <>
                    <div className="ui-table-scroll">
                        <table className="ui-table">
                            {caption && <caption className="sr-only">{caption}</caption>}
                            <thead>
                                <tr>
                                    {columns.map((c) => (
                                        <th key={c.key} scope="col" className={c.numeric ? 'is-num' : undefined} style={c.width ? { width: c.width } : undefined}>{c.header}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((r) => (
                                    <tr
                                        key={rowKey(r)}
                                        className={onRowClick ? 'is-clickable' : undefined}
                                        onClick={onRowClick ? () => onRowClick(r) : undefined}
                                        tabIndex={onRowClick ? 0 : undefined}
                                        onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(r) } } : undefined}
                                    >
                                        {columns.map((c) => (
                                            <td key={c.key} className={[c.numeric && 'is-num', c.muted && 'is-muted'].filter(Boolean).join(' ') || undefined}>{c.render(r)}</td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {renderMobile && (
                        <div className="ui-rlist">
                            {rows.map((r) => (
                                <div key={rowKey(r)}>{renderMobile(r)}</div>
                            ))}
                        </div>
                    )}
                </>
            )}
            {footer}
        </div>
    )
}

export function Pagination({ page, pageCount, total, onPage, label }: { page: number; pageCount: number; total?: number; onPage: (p: number) => void; label?: ReactNode }) {
    return (
        <div className="ui-pagination">
            <span>{label ?? (total !== undefined ? `${total} registros · página ${page + 1} de ${Math.max(1, pageCount)}` : `Página ${page + 1} de ${Math.max(1, pageCount)}`)}</span>
            <div className="ui-pagination__controls">
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={page <= 0} onClick={() => onPage(page - 1)}>
                    <Icon name="chevronLeft" size={16} /> Anterior
                </button>
                <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)}>
                    Siguiente <Icon name="chevronRight" size={16} />
                </button>
            </div>
        </div>
    )
}

export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
    return <div className={['ui-toolbar', className].filter(Boolean).join(' ')} role="toolbar">{children}</div>
}

export function Chips<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; count?: number }[]; label: string }) {
    return (
        <div className="ui-chips" role="group" aria-label={label}>
            {options.map((o) => (
                <button key={o.value} type="button" className="ui-chip" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
                    {o.label}
                    {o.count !== undefined && <span className="ui-chip__count">{o.count}</span>}
                </button>
            ))}
        </div>
    )
}

/** Chips de selección múltiple (p. ej. días de la semana). */
export function MultiChips<T extends string | number>({ value, onChange, options, label }: { value: T[]; onChange: (v: T[]) => void; options: { value: T; label: ReactNode; title?: string }[]; label: string }) {
    return (
        <div className="ui-chips" role="group" aria-label={label}>
            {options.map((o) => {
                const on = value.includes(o.value)
                return (
                    <button key={String(o.value)} type="button" className="ui-chip" aria-pressed={on} title={o.title} aria-label={o.title}
                        onClick={() => onChange(on ? value.filter((x) => x !== o.value) : [...value, o.value])}>
                        {o.label}
                    </button>
                )
            })}
        </div>
    )
}

export function Tabs<T extends string>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode }[]; label: string }) {
    return (
        <div className="ui-tabs" role="tablist" aria-label={label}>
            {tabs.map((t) => (
                <button key={t.value} type="button" role="tab" aria-selected={t.value === value} className="ui-tab" onClick={() => onChange(t.value)}>
                    {t.label}
                </button>
            ))}
        </div>
    )
}

export function Avatar({ name, size = 'md', square }: { name: string; size?: 'sm' | 'md' | 'lg'; square?: boolean }) {
    const initials = (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('') || '?'
    return (
        <span className={['ui-avatar', size !== 'md' && `ui-avatar--${size}`, square && 'ui-avatar--square'].filter(Boolean).join(' ')} aria-hidden="true">
            {initials}
        </span>
    )
}

export function KeyValue({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
    return (
        <dl className="ui-kv">
            {items.map((it, i) => (
                <div key={i} style={{ display: 'contents' }}>
                    <dt>{it.label}</dt>
                    <dd>{it.value}</dd>
                </div>
            ))}
        </dl>
    )
}

export function Divider() {
    return <hr className="ui-divider" />
}
