import { createBrowserClient } from '@supabase/ssr'
import { offlineReadFetch } from '@/lib/offline/read-cache'

export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    // Lecturas con copia en el dispositivo (lib/offline/read-cache.ts): los módulos abren sin internet.
    { global: { fetch: offlineReadFetch } }
  )
}
