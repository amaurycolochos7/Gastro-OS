/**
 * Copia texto al portapapeles. Safari 12 (iPad mini 2) no tiene navigator.clipboard,
 * así que se cae al método antiguo con un campo temporal.
 */
export async function copyText(text: string): Promise<boolean> {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text)
            return true
        }
    } catch { /* se prueba el método antiguo */ }
    try {
        const ta = document.createElement('textarea')
        ta.value = text
        ta.contentEditable = 'true'
        ta.readOnly = false
        ta.setAttribute('aria-hidden', 'true')
        ta.style.position = 'fixed'
        ta.style.top = '0'
        ta.style.left = '-9999px'
        document.body.appendChild(ta)
        const range = document.createRange()
        range.selectNodeContents(ta)
        const sel = window.getSelection()
        if (sel) { sel.removeAllRanges(); sel.addRange(range) }
        ta.setSelectionRange(0, text.length)
        const ok = document.execCommand('copy')
        document.body.removeChild(ta)
        return ok
    } catch {
        return false
    }
}
