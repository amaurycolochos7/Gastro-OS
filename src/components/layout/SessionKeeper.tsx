'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { startSessionBackup } from '@/lib/auth/session-backup'

/** No dibuja nada: mantiene al día la copia de seguridad de la sesión (ver lib/auth/session-backup.ts). */
export function SessionKeeper() {
    useEffect(() => startSessionBackup(createClient()), [])
    return null
}
