// Número con el que se pide el código de vinculación a WhatsApp.
//
// WhatsApp identifica los celulares de México como 521 + 10 dígitos (así aparecen las sesiones ya vinculadas: 13 dígitos),
// aunque el «1» ya no se marque al llamar. El panel guarda los números como 52 + 10. Si el código se pide para «52…», WhatsApp
// lo ata a un número que no es el de la cuenta y el celular lo rechaza: «No se pudo vincular el dispositivo. Comprueba que el
// número de teléfono sea correcto» (visto el 29-nov con Rizzi). Por eso, para México se pide con el 1.
export function pairingNumber(digits) {
    const d = String(digits || '').replace(/\D/g, '');
    if (/^52\d{10}$/.test(d)) return '521' + d.slice(2);
    return d;
}
