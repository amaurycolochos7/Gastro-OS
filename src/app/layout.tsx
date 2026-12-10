import type { Metadata, Viewport } from "next";
import "./globals.css";
// Sistema de diseño (orden importa: tokens → fundamentos → componentes → layouts → módulos).
import "../styles/tokens.css";
import "../styles/foundations.css";
import "../styles/components/controls.css";
import "../styles/components/overlays.css";
import "../styles/components/feedback.css";
import "../styles/components/data.css";
import "../styles/layouts/shell.css";
import "../styles/layouts/auth.css";
import "../styles/legacy.css";
import "../styles/modules/commerce.css";
import "../styles/modules/pages.css";
import "../styles/modules/cash-close.css";
import "../styles/modules/wa-bot.css";
import "../styles/modules/wa-inbox.css";
import { SessionKeeper } from "@/components/layout/SessionKeeper";

// Sin descarga de fuentes: la pila del sistema usa San Francisco en iPad/Mac y
// Segoe UI en Windows (ver --font-system en styles/tokens.css).

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // El zoom del usuario ya no se bloquea (accesibilidad). El zoom accidental por
  // doble toque se evita con `touch-action: manipulation` en los controles.
  viewportFit: "cover",
  themeColor: "#f5f5f7",
};

export const metadata: Metadata = {
  title: "GastroOS - Sistema de Punto de Venta",
  description: "Sistema de punto de venta para restaurantes y negocios de comida",
  // iPad/iPhone: "Agregar a pantalla de inicio" abre GastroOS a pantalla
  // completa, sin la barra de Safari.
  appleWebApp: {
    capable: true,
    title: "GastroOS",
    statusBarStyle: "default",
  },
};

/**
 * Corre antes de pintar (inline en <head>):
 * - `no-flexgap` en <html> si el navegador no soporta `gap` en flexbox
 *   (Safari < 14.1, p. ej. iPad mini 2 con iOS 12). Activa los fallbacks
 *   que genera postcss/legacy-safari.cjs.
 * - `--app-h`: alto visible real (window.innerHeight). En Safari de iPad
 *   100vh incluye zonas tapadas por la barra del navegador.
 * - Guarda el aviso "Instalar app" de Chrome/Edge para el botón del menú (lib/offline/install.ts).
 */
const BOOT_SCRIPT = `(function(){var d=document.documentElement;
try{var f=document.createElement('div');f.style.display='flex';f.style.flexDirection='column';f.style.rowGap='1px';f.style.position='absolute';f.style.visibility='hidden';
f.appendChild(document.createElement('div'));f.appendChild(document.createElement('div'));d.appendChild(f);
var ok=f.scrollHeight===1;d.removeChild(f);if(!ok)d.className+=' no-flexgap';}catch(e){}
function h(){d.style.setProperty('--app-h',window.innerHeight+'px');}
h();window.addEventListener('resize',h);window.addEventListener('orientationchange',function(){setTimeout(h,300);});
document.addEventListener('webkitfullscreenchange',function(){setTimeout(h,300);});
document.addEventListener('fullscreenchange',function(){setTimeout(h,300);});
window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__gosBIP=e;});})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        {/* Next 16 sólo emite "mobile-web-app-capable"; iOS ≤ 16.3 necesita esta. */}
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      </head>
      <body>
        <SessionKeeper />
        {children}
      </body>
    </html>
  );
}
