import path from "node:path";
import type { NextConfig } from "next";

const POLYFILLS = path.resolve(__dirname, "src/polyfills.ts");

const nextConfig: NextConfig = {
  output: "standalone",
  // Cabeceras defensivas (no cambian el contenido): sin iframes de terceros ni adivinado de tipos.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    }];
  },
  // Compatibilidad con tablets antiguas (iPad mini 2 / iOS 12, Safari 12).
  // Los targets están en "browserslist" de package.json. El build usa webpack
  // (`next build --webpack`) porque el runtime de Turbopack no se transpila
  // y usa ?. / ?? que Safari 12 no entiende (la app no arranca → no hay login).
  // Estos paquetes se publican con sintaxis moderna y hay que transpilarlos.
  transpilePackages: [
    "cookie",
    "@supabase/ssr",
    "@supabase/supabase-js",
    "@supabase/auth-js",
    "@supabase/postgrest-js",
    "@supabase/realtime-js",
    "@supabase/storage-js",
    "@supabase/functions-js",
    "iceberg-js",
  ],
  webpack: (config, { isServer }) => {
    if (!isServer) {
      // Polyfills como primer módulo del entry del App Router.
      const originalEntry = config.entry;
      config.entry = async () => {
        const entries = await originalEntry();
        const main = entries["main-app"];
        if (Array.isArray(main) && !main.includes(POLYFILLS)) {
          main.unshift(POLYFILLS);
        }
        return entries;
      };

      // Sistema de diseño en un solo chunk compartido: los componentes de UI
      // (Icon, Button, Field, Overlay, Data…) quedan por debajo del umbral de
      // splitChunks y se duplicaban dentro de cada página (+4–6 KB gz por ruta).
      // Así se descargan una vez y quedan en caché para todas las pantallas.
      const splitChunks = config.optimization?.splitChunks;
      if (splitChunks && typeof splitChunks === "object") {
        splitChunks.cacheGroups = {
          ...(splitChunks.cacheGroups || {}),
          gastroUi: {
            test: /[\\/]src[\\/](components[\\/](ui|layout)[\\/]|components[\\/]LimitReachedModal|lib[\\/](navigation|format|support|context[\\/]DialogContext))/,
            name: "gastro-ui",
            chunks: "all",
            minChunks: 2,
            minSize: 0,
            priority: 30,
            enforce: true,
            reuseExistingChunk: true,
          },
        };
      }
    }
    return config;
  },
};

export default nextConfig;
