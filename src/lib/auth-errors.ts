/**
 * Traduce los mensajes de Supabase Auth (GoTrue) a español comprensible.
 * Si el mensaje no se reconoce, se devuelve un texto genérico (sin detalles técnicos).
 */
const MAP: [RegExp, string][] = [
    [/user is banned/i, 'Tu usuario fue desactivado y no tienes acceso. Habla con el dueño del negocio.'],
    [/invalid login credentials/i, 'El correo o la contraseña no son correctos.'],
    [/email not confirmed/i, 'Confirma tu correo antes de iniciar sesión. Revisa tu bandeja de entrada.'],
    [/user already registered|already been registered/i, 'Ya existe una cuenta con este correo. Inicia sesión o recupera tu contraseña.'],
    [/password should be at least|password is too short/i, 'La contraseña es demasiado corta.'],
    [/weak password|password is known to be weak/i, 'Elige una contraseña más segura.'],
    [/rate limit|too many requests|security purposes/i, 'Demasiados intentos. Espera un momento e inténtalo de nuevo.'],
    [/unable to validate email|invalid email|email address .* is invalid/i, 'El correo no es válido.'],
    [/new password should be different/i, 'La nueva contraseña debe ser distinta de la anterior.'],
    [/auth session missing|session.*expired|jwt expired/i, 'Tu sesión venció. Vuelve a abrir el enlace o inicia sesión de nuevo.'],
    [/signups not allowed|signup is disabled/i, 'El registro no está disponible en este momento.'],
    [/failed to fetch|network/i, 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.'],
]

export function authErrorMessage(message?: string | null): string {
    if (!message) return 'Ocurrió un error. Inténtalo de nuevo.'
    for (const [re, text] of MAP) if (re.test(message)) return text
    return 'No se pudo completar la operación. Inténtalo de nuevo.'
}
