/**
 * Parche de whatsapp-web.js: desactiva el reemplazo del constructor Error de
 * Client.js (el bloque «ocVersion»).
 *
 * Ese reemplazo se hizo para esquivar la detección de «cliente oficial» de
 * versiones viejas de WhatsApp Web. En el WhatsApp Web actual (2025+) impide que
 * llegue a definirse window.Debug.VERSION y client.initialize() se queda
 * colgado con «auth timeout».
 *
 * Prueba A/B (la misma que dejó Joinfy):
 *   - CON el reemplazo:  Debug.VERSION no aparece nunca (60 s probados)
 *   - SIN el reemplazo:  Debug.VERSION aparece en 2 s
 */
const fs = require('fs');
const path = require('path');

const clientPath = path.join(__dirname, 'node_modules', 'whatsapp-web.js', 'src', 'Client.js');

if (!fs.existsSync(clientPath)) {
    console.log('[patch-wwebjs] Client.js not found, skipping patch');
    process.exit(0);
}

let code = fs.readFileSync(clientPath, 'utf-8');

if (code.includes('PATCHED: Disabled Error constructor override')) {
    console.log('[patch-wwebjs] already patched, skipping');
    process.exit(0);
}

const marker = '// ocVersion';
const idx = code.indexOf(marker);
if (idx === -1) {
    console.log('[patch-wwebjs] ocVersion marker not found, skipping patch');
    process.exit(0);
}

const evalStart = code.indexOf('await page.evaluateOnNewDocument(() => {', idx);
if (evalStart === -1 || evalStart > idx + 500) {
    console.log('[patch-wwebjs] evaluateOnNewDocument block not found near ocVersion, skipping patch');
    process.exit(0);
}

const evalEnd = code.indexOf('});', evalStart + 40);
if (evalEnd === -1) {
    console.log('[patch-wwebjs] Could not find end of evaluateOnNewDocument block, skipping patch');
    process.exit(0);
}

const blockToReplace = code.substring(evalStart, evalEnd + 3);
const replacement = `/* PATCHED: Disabled Error constructor override - breaks modern WA Web (2025+)
${blockToReplace.split('\n').map(l => ' * ' + l).join('\n')}
 */`;

code = code.substring(0, evalStart) + replacement + code.substring(evalEnd + 3);
fs.writeFileSync(clientPath, code, 'utf-8');
console.log('[patch-wwebjs] Patched Client.js: disabled ocVersion Error override');
