import path from "node:path";
import type { NextConfig } from "next";

const POLYFILLS = path.resolve(__dirname, "src/polyfills.ts");

const nextConfig: NextConfig = {
  output: "standalone",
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
    }
    return config;
  },
};

export default nextConfig;
