import { type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'

export async function middleware(request: NextRequest) {
    return await updateSession(request)
}

export const config = {
    matcher: [
        // /descargas: el programa de impresión se baja en la PC de la impresora, quizá sin sesión.
        '/((?!_next/static|_next/image|favicon.ico|descargas/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
}
