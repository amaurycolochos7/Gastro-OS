# Layouts

## Panel (dashboard)
`src/app/dashboard/layout.tsx` → `ToastProvider > DialogProvider > SubscriptionGuard + AppShell`.
`AppShell` (`src/components/layout/AppShell.tsx`):
- ≥ 1181 px: barra lateral de 248 px con grupos (General, Operación, Catálogo, Análisis, Configuración).
- 769–1180 px (tablet): riel de 76 px con etiquetas cortas; el usuario puede fijarlo (localStorage `gastroos.sidebar.rail`).
- ≤ 768 px: barra superior + cajón lateral.
- POS y Cocina (`WORKSPACE_ROUTES`) usan `app-main--workspace` (sin márgenes, alto completo `--app-h`).
- `RequireAccess` muestra "No tienes acceso" si el rol no puede ver la ruta.

Contenido de cada página: `Page` + `PageHeader` + `Section`. Anchos: default (1200), narrow (760,
ajustes), wide.

## Acceso (login, registro, recuperación, onboarding)
`src/app/(auth)/components/AuthHeroLayout.tsx`: panel de marca oscuro liso (≥ 1024 px, sin foto)
+ columna de formulario que hace scroll natural (nunca recorta el botón). Tarjeta `.auth__card`,
formulario `.auth__form`, opciones `.choice-grid` / `.choice`.

## Estados de cuenta y errores
`AccountStatus` (`src/components/layout/AccountStatus.tsx`): icono en círculo por tono, título,
negocio, texto, acciones apiladas y nota. Se usa en: cuenta eliminada, suspendida, plan vencido
(con `wide` para las opciones de plan), aceptar términos, verificar correo, 404 y error.

## Lectura
`/terms`: `.reading` > `.reading__inner` > `.reading__doc` (ancho 720 px).

## Administración de plataforma
`src/app/admin/layout.tsx`: barra clara del sistema (`.admin-header`), `ToastProvider`, salir con
`AlertDialog`. El contenido usa `admin.css` ya normalizado a tokens.
