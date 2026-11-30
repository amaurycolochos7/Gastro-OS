import { Icon } from '@/components/ui/Icon'

interface AuthHeroLayoutProps {
    heroTitle: string
    heroDescription: string
    heroFeatures?: string[]
    brandSubtitle: string
    /** Título grande sobre la tarjeta (p. ej. "Inicia sesión"). Si no se da, se usa brandSubtitle. */
    title?: string
    children: React.ReactNode
}

/**
 * Layout de acceso: panel de marca sobrio (≥1024 px, sin fotografía de stock) +
 * columna del formulario. La página hace scroll de forma natural: nunca recorta
 * el formulario en pantallas bajas (defecto H02 a 1024×768 y 1366×768).
 */
export default function AuthHeroLayout({ heroTitle, heroDescription, heroFeatures, brandSubtitle, title, children }: AuthHeroLayoutProps) {
    return (
        <div className="auth">
            <aside className="auth__panel" aria-hidden="true">
                <div>
                    <div className="auth__panel-brand">
                        <span className="auth__panel-logo">G</span>
                        GastroOS
                    </div>
                    <h2 className="auth__panel-title">{heroTitle}</h2>
                    <p className="auth__panel-text">{heroDescription}</p>
                    {heroFeatures && heroFeatures.length > 0 && (
                        <ul className="auth__features">
                            {heroFeatures.map((feature) => (
                                <li key={feature} className="auth__feature">
                                    <Icon name="checkCircle" size={20} />
                                    <span>{feature}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
                <p className="auth__panel-foot">© {new Date().getFullYear()} GastroOS</p>
            </aside>

            <main className="auth__main">
                <div className="auth__content">
                    <div className="auth__brand auth__brand--mobile">
                        <span className="auth__logo" aria-hidden="true">G</span>
                    </div>
                    <h1 className="auth__title">{title || brandSubtitle}</h1>
                    {title && <p className="auth__subtitle">{brandSubtitle}</p>}

                    {children}

                    <div className="auth__footer">
                        <Icon name="lock" size={16} />
                        <span>Conexión segura</span>
                        <span aria-hidden="true">·</span>
                        <a className="auth__link" href="/terms">Términos</a>
                    </div>
                </div>
            </main>
        </div>
    )
}
