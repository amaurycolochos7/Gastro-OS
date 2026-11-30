'use client'

import { Icon } from '@/components/ui/Icon'

/** Botón mostrar/ocultar contraseña (accesible por teclado y lector de pantalla). */
export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
    return (
        <button
            type="button"
            className="ui-btn ui-btn--plain ui-btn--icon ui-btn--sm"
            onClick={onToggle}
            aria-label={shown ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            aria-pressed={shown}
            style={{ color: 'var(--ink-2)' }}
        >
            <Icon name={shown ? 'eyeOff' : 'eye'} size={18} />
        </button>
    )
}
