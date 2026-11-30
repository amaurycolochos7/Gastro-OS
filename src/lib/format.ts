/** Utilidades de presentación (solo texto; no alteran cálculos). */

/** Primera letra en mayúscula: "lunes, 30 de noviembre" → "Lunes, 30 de noviembre". */
export function capitalize(text: string): string {
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text
}
