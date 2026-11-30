import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Bot de WhatsApp: servicio aparte (Node + whatsapp-web.js), tiene su propio Dockerfile.
    "services/**",
    // Herramientas de Node (CommonJS) del sistema de diseño y QA; no son código de la app.
    "scripts/**",
  ]),
]);

export default eslintConfig;
