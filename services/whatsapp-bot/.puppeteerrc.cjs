// No se descarga un Chrome propio (150 MB): se usa el Chrome o Edge que ya
// tiene la computadora. Si no hay ninguno, el bot lo dice con claridad al
// arrancar. Para usar otro navegador: PUPPETEER_EXECUTABLE_PATH en .env.
module.exports = { skipDownload: true };
