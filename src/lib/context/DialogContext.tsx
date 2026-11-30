'use client'

import { createContext, useContext, useState, ReactNode, useCallback } from 'react'
import { AlertDialog, type AlertTone } from '@/components/ui/Overlay'

interface ConfirmOptions {
    title: string
    message: string
    confirmText?: string
    cancelText?: string
    variant?: 'danger' | 'warning' | 'primary'
}

interface AlertOptions {
    title: string
    message: string
    buttonText?: string
    variant?: 'danger' | 'warning' | 'success' | 'primary'
}

interface DialogContextType {
    confirm: (options: ConfirmOptions) => Promise<boolean>
    alert: (options: AlertOptions) => Promise<void>
}

const DialogContext = createContext<DialogContextType | null>(null)

export function useDialog() {
    const context = useContext(DialogContext)
    if (!context) {
        throw new Error('useDialog must be used within DialogProvider')
    }
    return context
}

const toneOf = (v?: string): AlertTone => (v === 'danger' ? 'danger' : v === 'warning' ? 'warning' : v === 'success' ? 'success' : 'accent')

/**
 * confirm()/alert() asíncronos con el AlertDialog del sistema de diseño
 * (foco atrapado, Esc = cancelar, restauración de foco). Misma API de siempre.
 */
export function DialogProvider({ children }: { children: ReactNode }) {
    const [confirmState, setConfirmState] = useState<{
        options: ConfirmOptions
        resolve: (value: boolean) => void
    } | null>(null)

    const [alertState, setAlertState] = useState<{
        options: AlertOptions
        resolve: () => void
    } | null>(null)

    const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
        return new Promise((resolve) => {
            setConfirmState({ options, resolve })
        })
    }, [])

    const alert = useCallback((options: AlertOptions): Promise<void> => {
        return new Promise((resolve) => {
            setAlertState({ options, resolve })
        })
    }, [])

    const closeConfirm = (value: boolean) => {
        confirmState?.resolve(value)
        setConfirmState(null)
    }

    const closeAlert = () => {
        alertState?.resolve()
        setAlertState(null)
    }

    return (
        <DialogContext.Provider value={{ confirm, alert }}>
            {children}

            <AlertDialog
                open={!!confirmState}
                title={confirmState?.options.title || ''}
                message={confirmState?.options.message}
                tone={toneOf(confirmState?.options.variant)}
                confirmText={confirmState?.options.confirmText || 'Confirmar'}
                cancelText={confirmState?.options.cancelText || 'Cancelar'}
                onConfirm={() => closeConfirm(true)}
                onCancel={() => closeConfirm(false)}
            />

            <AlertDialog
                open={!!alertState}
                title={alertState?.options.title || ''}
                message={alertState?.options.message}
                tone={toneOf(alertState?.options.variant)}
                confirmText={alertState?.options.buttonText || 'Entendido'}
                onConfirm={closeAlert}
            />
        </DialogContext.Provider>
    )
}
