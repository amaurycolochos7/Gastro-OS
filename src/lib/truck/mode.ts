// Modo «Food truck · Una persona»: preferencia de ESTE dispositivo, por operador, negocio y sucursal.
// No cambia ventas, turnos, permisos ni la configuración de cocina: solo la forma de trabajar.
import { useSyncExternalStore } from 'react'
import { useBusiness } from '@/lib/context/BusinessContext'

const EVENT = 'gos-truck-mode'
export const truckKey = (userId: string, businessId: string, branchId: string | null) => `gos.truck:${userId}:${businessId}:${branchId ?? ''}`
export const truckDraftKey = (userId: string, businessId: string, branchId: string | null) => `gos.truck.draft:${userId}:${businessId}:${branchId ?? ''}`

function read(key: string): boolean {
    try { return localStorage.getItem(key) === '1' } catch { return false }
}

function subscribe(cb: () => void) {
    window.addEventListener(EVENT, cb)
    window.addEventListener('storage', cb)
    return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb) }
}

/** null mientras se desconoce (render del servidor). */
export function useTruckMode() {
    const { userId, businessId, branchId } = useBusiness()
    const key = truckKey(userId ?? '', businessId ?? '', branchId)
    const on = useSyncExternalStore<boolean | null>(subscribe, () => read(key), () => null)
    const set = (value: boolean) => {
        try {
            if (value) localStorage.setItem(key, '1')
            else localStorage.removeItem(key)
        } catch { /* sin almacenamiento */ }
        window.dispatchEvent(new Event(EVENT))
    }
    return { on, set }
}
