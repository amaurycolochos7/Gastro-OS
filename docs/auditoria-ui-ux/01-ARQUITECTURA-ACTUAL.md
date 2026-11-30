# 01 — Arquitectura actual

> Auditoría de solo lectura sobre el commit `f27d3d1` (rama `main`, 2026-11-29). Todos los datos provienen del código fuente; las cifras se obtuvieron con scripts de extracción sobre `src/`.

## 1. Stack y versiones

| Capa | Tecnología | Versión instalada | Evidencia |
|---|---|---|---|
| Framework | Next.js (App Router) | 16.1.6 | `package.json`, `node_modules/next/package.json` |
| UI | React / React DOM | 19.2.3 | `package.json` |
| Lenguaje | TypeScript | 5.9.3 | `tsconfig.json` |
| Backend de datos | Supabase **self-hosted** (Postgres + GoTrue + PostgREST + Realtime + Kong) | `@supabase/supabase-js` 2.95.3, `@supabase/ssr` 0.8.0 | `src/lib/supabase/*`, `infra/supabase/docker-compose.yml` |
| Polyfills | core-js | 3.51.0 | `src/polyfills.ts` (inyectado en `main-app` vía `next.config.ts`) |
| CSS (build) | PostCSS + `@tailwindcss/postcss` 4.1.18 + plugin propio `postcss/legacy-safari.cjs` | — | `postcss.config.mjs` |
| Bundler | webpack (`next build --webpack`) | — | `package.json` scripts |
| Navegadores objetivo | `browserslist`: chrome ≥64, edge ≥79, firefox ≥67, safari ≥12, ios_saf ≥12 | — | `package.json` |
| Despliegue | Docker (`Dockerfile`, output `standalone`) en Dokploy, autodeploy desde `main` | — | `Dockerfile`, `next.config.ts` |
| Servicios externos propios | Agente de impresión (Node, `services/print-agent`), bot de WhatsApp (`services/whatsapp-bot`) | — | `services/` |

**Tailwind está instalado pero no se usa:** ningún CSS contiene `@import "tailwindcss"` ni `@tailwind`; ninguna clase utilitaria de Tailwind aparece en el JSX (las clases `flex`, `gap-sm`, `text-muted`… son utilidades propias definidas en `globals.css`). El plugin PostCSS de Tailwind solo pasa el CSS por su pipeline.

## 2. Arquitectura frontend / backend

```
Navegador (React 19, client components)
   │  supabase-js (anon key + JWT de sesión)  ──►  Kong → PostgREST / GoTrue / Realtime   (RLS en Postgres)
   │  fetch('/api/...')                       ──►  Route handlers de Next (Node)  ──► service role (createAdminClient)
   │
Servidor Next (App Router)
   ├─ middleware.ts → lib/supabase/middleware.ts  (refresca sesión, redirige a /login si no hay usuario)
   ├─ layouts de servidor: dashboard/layout.tsx, admin/layout.tsx (validan sesión, términos, membresía, suscripción, admin)
   └─ /api/*  (impresión, WhatsApp, alta de empleados, endpoint de prueba)
Servicios: print-agent (Windows, long-poll a /api/print-agent/poll) · whatsapp-bot (red interna Dokploy)
```

- **26 de 30 páginas son client components** (`'use client'`). La lógica de datos vive en los componentes: consultan Supabase directamente desde el navegador (22 tablas, 27 RPC distintas en todo `src/`) y dependen de RLS para la seguridad.
- Las 4 páginas de servidor son `app/page.tsx` (redirección), `admin/page.tsx` (redirección), `terms/page.tsx` y `register/verify/page.tsx`; además los layouts `dashboard/layout.tsx` y `admin/layout.tsx` hacen validaciones en servidor.
- No hay capa de servicios/repositorios en el cliente: cada página arma sus consultas (`supabase.from(...)`) inline.
- Existe una capa de dominio mínima: `src/domain/orders/state-machine.ts` (54 líneas) y `src/lib/limits.ts`, `src/lib/permissions.ts`, `src/lib/print/*`, `src/lib/whatsapp/*`.

## 3. Estructura de carpetas (resumen real)

```
src/
├─ app/
│  ├─ (auth)/            login, register, register/verify, forgot-password, reset-password, onboarding
│  │  └─ components/     AuthHeroLayout, GoogleSignInButton
│  ├─ account/           blocked, suspended
│  ├─ admin/             layout, page (redirect), businesses, admin.css (1 682 líneas), AdminLogoutButton
│  ├─ api/               print/*, print-agent/*, team/create-member, test-inventory, whatsapp/*
│  ├─ auth/callback/     route handler OAuth/correo
│  ├─ billing/upgrade/
│  ├─ dashboard/         layout, loading, page + analytics, audit, cash, inventory, kitchen, menu(+recipes),
│  │  │                  orders, pos, reports, settings/{business,plan,printing,team,whatsapp}
│  │  └─ components/     Sidebar, FullscreenButton, SubscriptionGuard, UpdateFlyer
│  ├─ terms/ (+accept)
│  ├─ globals.css        10 406 líneas — TODO el estilo de la app salvo admin y 2 CSS Modules
│  ├─ layout.tsx         raíz: fuente Inter, metadatos, script de arranque (flex-gap / --app-h)
│  └─ manifest.ts
├─ domain/orders/state-machine.ts
├─ lib/  context/{BusinessContext,DialogContext}, print/, supabase/, whatsapp/, limits, password, permissions, types
├─ middleware.ts · instrumentation.ts · polyfills.ts
```

No existe `src/components/` compartido: los componentes reutilizables están dispersos en `app/dashboard/components`, `app/(auth)/components` y dentro de las propias páginas.

## 4. Enrutamiento

- **App Router** basado en archivos: 30 `page.tsx`, 4 `layout.tsx`, 1 `loading.tsx`, 19 `route.ts` (18 en `/api` + `/auth/callback`), `manifest.ts`, `icon.png`, `apple-icon.png`.
- **Grupo de rutas** `(auth)` con layout transparente (`return children`).
- **Sin** `error.tsx`, `not-found.tsx`, `global-error.tsx` ni `template.tsx` → se usan las páginas de error por defecto de Next. Verificado en ejecución: una URL inexistente sin sesión redirige a `/login` (el middleware actúa antes del 404).
- **Rutas dinámicas** solo en API: `[id]`, `[orderId]`. En la interfaz se usan parámetros de consulta: `/dashboard/menu/recipes?product=` (sí se procesa) y `/dashboard/orders?open=` (no se procesa).
- **Middleware** (`src/middleware.ts`): corre en todo salvo `_next/static`, `_next/image`, `favicon.ico`, `manifest.webmanifest`, `descargas/` e imágenes. Rutas públicas: `/login`, `/register*`, `/forgot-password`, `/auth/callback`, `/api*` y `/` exacta.

## 5. Autenticación

- Supabase Auth (GoTrue self-hosted) con correo/contraseña y Google OAuth (`GoogleSignInButton` → `/auth/callback`).
- Sesión en cookies vía `@supabase/ssr`. En servidor se verifica el JWT ES256 localmente con JWKS cacheado (`src/lib/supabase/auth-user.ts`) en middleware, layout del dashboard e impresión; el resto de rutas API usa `auth.getUser()`.
- Cadena de guardas del dashboard (`src/app/dashboard/layout.tsx`): sesión → términos aceptados (`v2026-02-12`) → membresía activa (si no: `is_admin` → `/admin`, si no → `/onboarding`) → negocio no eliminado → suscripción activa (`/account/suspended` o `/billing/upgrade`).
- `SubscriptionGuard` repite la verificación de suscripción en el cliente cada 60 s.

## 6. Roles y permisos

- **Roles de negocio** (`src/lib/types.ts`): `OWNER`, `ADMIN`, `CASHIER`, `KITCHEN`, `INVENTORY` (5).
- **Rol de plataforma**: administrador global (RPC `is_admin`), con área `/admin`.
- **Matriz** `src/lib/permissions.ts`: 24 permisos (`product:*`, `category:*`, `cash_register:*`, `order:*`, `payment:*`, `inventory:*`, `recipe:edit`, `purchase:register`, `report:*`, `user:*`, `business:config`, `data:export`) con *overrides* por negocio (`set_permission_override`).
- **Aplicación**: el menú filtra por permiso (`NAV_ITEMS`), pero la mayoría de páginas **no** tienen guarda propia; dependen de RLS. Guardas explícitas solo en: audit (OWNER/ADMIN), settings/team, settings/business, settings/whatsapp (OWNER), printing (edición OWNER/ADMIN) y acciones de órdenes (`hasPermission`). Detalle en `11-DEPENDENCIAS-Y-RIESGOS.md`.

## 7. Estado

- Sin librería de estado global. `useState` local (**280** declaraciones en total; 49 solo en el POS) y `useEffect` (50).
- Contextos: `BusinessContext` (negocio, rol y usuario, ahora hidratado desde el servidor) y `DialogContext` (confirm/alert asíncronos).
- Tiempo real: Supabase Realtime en POS y Cocina (2 canales) con sondeo de respaldo. 12 `setInterval` en total (heartbeat 60 s, guardia 60 s, cocina 10 s, impresión 5 s, WhatsApp 3–20 s, etc.).
- `localStorage` solo para el flyer de novedades.

## 8. Layouts

| Layout | Archivo | Tipo | Usado por |
|---|---|---|---|
| Raíz | `src/app/layout.tsx` | servidor | Todo. Fuente Inter (`next/font/google`, variable `--font-sans`), metadatos PWA, script de arranque (`no-flexgap`, `--app-h`) |
| Auth | `src/app/(auth)/layout.tsx` | transparente | Grupo `(auth)` |
| Dashboard | `src/app/dashboard/layout.tsx` | servidor | `/dashboard/*`: guardas + `BusinessProvider` + `DialogProvider` + `SubscriptionGuard` + `Sidebar` + `<main class="main-content">` + `UpdateFlyer` |
| Admin | `src/app/admin/layout.tsx` | servidor | `/admin/*`: header superior propio, `admin.css` |
| *AuthHeroLayout* (componente) | `src/app/(auth)/components/AuthHeroLayout.tsx` | visual | login, register, forgot-password, reset-password |

Además existen **pantallas autónomas** sin layout compartido: onboarding y verify (tarjeta centrada `.auth-page`), terms y terms/accept (estilos en línea), account/blocked (objeto `styles`), account/suspended y billing/upgrade (`<style jsx>`).

## 9. Estilos, iconos y tipografía

- **Cinco mecanismos de estilo conviviendo**:
  1. `globals.css` (10 406 líneas, clases globales).
  2. `admin/admin.css` (1 682 líneas, prefijo `admin-`, paleta propia).
  3. CSS Modules (`printing.module.css`, `whatsapp.module.css`).
  4. `<style jsx>` (styled-jsx) en `account/suspended` y `billing/upgrade`.
  5. Estilos en línea: **260** `style={{…}}` y **213** colores hex dentro de TSX.
- **Iconos**: no hay librería. Son **155 `<svg>` en línea** copiados a mano (estilo Lucide), más un objeto `Icons` en el Sidebar, 11 componentes `Icon*` en el admin y emojis (🚫) en los modales de límite.
- **Tipografía**: Inter (Google Fonts vía `next/font`) en `--font-sans`; monoespaciadas ad hoc (`monospace`, `ui-monospace`, `'SF Mono'`).
- **Compatibilidad**: plugin `postcss/legacy-safari.cjs` (expande `inset`, prefijos `-webkit-`, respaldo de flex `gap` bajo `html.no-flexgap`), polyfills core-js y build webpack para Safari 12 (iPad mini 2).

## 10. Dependencias relacionadas con el diseño

Ninguna dependencia de UI de terceros (ni componentes, ni iconos, ni gráficas, ni animaciones). Las gráficas de Reportes son barras hechas con `div` y CSS. Todo el diseño depende de `globals.css` y del marcado de cada página, lo que **facilita** un rediseño (no hay que quitar librerías) pero **obliga** a tocar archivo por archivo, porque no hay componentes base.
