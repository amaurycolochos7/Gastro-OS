'use client'

import { useEffect, useState } from 'react'
import { Modal } from '@/components/ui/Overlay'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { canPromptInstall, isIos, isStandalone, promptInstall, watchInstall } from '@/lib/offline/install'

/**
 * "Instalar app" en el menú. Con el aviso del navegador (Android, Chrome/Edge en PC) instala en un
 * toque; en iPhone/iPad (y navegadores sin aviso) explica los pasos. Ya instalada: no aparece.
 */
export function InstallAppButton() {
    const [ready, setReady] = useState(false)
    const [installed, setInstalled] = useState(false)
    const [, setTick] = useState(0)
    const [help, setHelp] = useState(false)

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura del navegador al montar
        setInstalled(isStandalone())
        setReady(true)
        return watchInstall(() => setTick((t) => t + 1))
    }, [])

    if (!ready || installed) return null

    const onClick = async () => {
        if (canPromptInstall()) {
            const ok = await promptInstall()
            if (ok) setInstalled(true)
            return
        }
        setHelp(true)
    }

    const ios = isIos()

    return (
        <>
            <button type="button" className="app-nav__item app-install-btn" onClick={onClick} title="Instalar GastroOS en este dispositivo">
                <span className="app-nav__icon"><Icon name="download" size={20} /></span>
                <span className="app-nav__label">Instalar app</span>
                <span className="app-nav__short" aria-hidden="true">Instalar</span>
            </button>
            <Modal
                open={help}
                onClose={() => setHelp(false)}
                size="sm"
                title="Instalar GastroOS"
                description="Queda como una app en tu pantalla de inicio y el Punto de venta funciona sin internet."
                footer={<Button variant="primary" onClick={() => setHelp(false)}>Entendido</Button>}
            >
                {ios ? (
                    <ol className="install-steps">
                        <li>Abre GastroOS en <strong>Safari</strong>.</li>
                        <li>Toca <strong>Compartir</strong> (el cuadro con la flecha hacia arriba).</li>
                        <li>Elige <strong>Agregar a pantalla de inicio</strong> y luego <strong>Agregar</strong>.</li>
                        <li>Abre GastroOS desde el ícono nuevo e inicia sesión una vez con internet.</li>
                    </ol>
                ) : (
                    <ol className="install-steps">
                        <li>Abre GastroOS en <strong>Chrome</strong> (Android) o <strong>Chrome/Edge</strong> (computadora).</li>
                        <li>Toca el menú <strong>⋮</strong> y elige <strong>Instalar app</strong> o <strong>Agregar a pantalla principal</strong>.</li>
                        <li>Abre GastroOS desde el ícono nuevo e inicia sesión una vez con internet.</li>
                    </ol>
                )}
                <p className="ui-hint" style={{ marginTop: 'var(--space-3)' }}>
                    Para usarlo sin internet, abre una vez el Punto de venta con conexión y con tu turno de caja abierto.
                </p>
            </Modal>
        </>
    )
}
