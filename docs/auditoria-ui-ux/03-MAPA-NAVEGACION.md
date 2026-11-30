# 03 — Mapa de navegación

> Commit `f27d3d1`. Fuentes: `NAV_ITEMS` y JSX de `src/app/dashboard/components/Sidebar.tsx`, layout admin, todos los `href`, `router.push/replace`, `redirect()` y `window.location.href` extraídos de `src/`.

## 1. Mecanismos de navegación existentes

| Mecanismo | Existe | Dónde | Detalle |
|---|---|---|---|
| Menú lateral (escritorio) | Sí | `Sidebar.tsx` (`aside.sidebar.desktop-only`) | 60 px con solo iconos; se expande a 220 px con `:hover` (en táctil queda fijo en 60 px por regla `@media (hover:none)`). Cabecera de cuenta (logo-inicial del negocio → /dashboard/settings/plan), 13 enlaces filtrados por rol, pie con Pantalla completa y Cerrar sesión |
| Menú superior | Solo en admin | `admin/layout.tsx` | Marca "GastroOS Admin", enlace único "Negocios", "Dashboard" y Cerrar sesión |
| Navegación móvil | Sí | `Sidebar.tsx` (`header.mobile-header` + `aside.mobile-drawer`) | ≤768 px: barra superior fija de 56 px con hamburguesa y nombre del negocio; drawer con los mismos enlaces |
| Pestañas | Sí (locales) | POS móvil (`.pos-tabs-mobile`: Catálogo / Orden / Cuentas), drawer admin (5 pestañas), filtros de Menú por categoría | No son rutas |
| Submenús / desplegables | No | — | Configuración está "aplanada" en 4 entradas del menú (Equipo, WhatsApp, Impresión, Configuración) |
| Breadcrumbs | Parcial | `.breadcrumb-link` (recipes, reports) y `.back-link` (audit, settings/*, plan) | Dos estilos distintos para "volver"; siempre a /dashboard o /dashboard/menu, no a la página anterior |
| Accesos rápidos | Mínimos | Banner de plan en Inicio → /dashboard/settings/plan; botón "Ir a Caja" en POS sin turno | Las tarjetas KPI del Inicio **no** son enlaces |
| Navegación contextual | Sí | POS → "Ver orden en detalle" (/dashboard/orders?open=ID, parámetro ignorado); Recetas → Menú | |
| Navegación por tablas/tarjetas | Interna | Filas/tarjetas abren modales (órdenes, auditoría, caja, admin), no rutas | |
| Redirecciones automáticas | Sí | middleware, layouts, SubscriptionGuard, callback | Ver `02-INVENTARIO-COMPLETO-RUTAS.md` |
| Navegación por rol | Sí | `NAV_ITEMS` con `permission`, `ownerOnly`, `kitchenOnly` | Ver §3 |
| Cancelar / regresar | Modales con ✕ / Cancelar; asistente de caja con "Atrás" | Sin historial propio; el botón Atrás del navegador funciona en rutas, no en modales |

## 2. Árbol jerárquico real

```
/  ──► redirige a /login (sin sesión) o /dashboard (con sesión)
│
├─ Públicas
│  ├─ /login ─┬─► /forgot-password ─► (correo) ─► /auth/callback?next=/reset-password ─► /reset-password ─► /dashboard
│  │          ├─► /register ─► /register/verify ─► /login
│  │          │       └─► /terms  ✗ (sin sesión redirige a /login)
│  │          └─► Google OAuth ─► /auth/callback ─► /admin | /onboarding
│  └─ /auth/callback
│
├─ Flujo de alta / estado de cuenta (redirecciones automáticas)
│  ├─ /onboarding (3 pasos) ─► /dashboard
│  ├─ /terms/accept ─► /dashboard   (enlaza a /terms)
│  ├─ /account/blocked   (solo "Cerrar sesión")
│  ├─ /account/suspended (sondeo → /dashboard; "Cerrar sesión")
│  └─ /billing/upgrade   (sondeo → /dashboard; "Cerrar sesión")
│
├─ /dashboard  (Sidebar)
│  ├─ [cabecera de cuenta] ─► /dashboard/settings/plan ─► (volver) /dashboard
│  ├─ Inicio            /dashboard            (banner de plan ─► /dashboard/settings/plan)
│  ├─ Punto de Venta    /dashboard/pos        (sin turno ─► /dashboard/cash; venta ─► /dashboard/orders?open=ID)
│  ├─ Ordenes           /dashboard/orders
│  ├─ Analítica         /dashboard/analytics
│  ├─ Cocina            /dashboard/kitchen    (solo si kitchen_enabled)
│  ├─ Caja              /dashboard/cash
│  ├─ Menu              /dashboard/menu
│  │   └─ (sin enlace)  /dashboard/menu/recipes?product=ID ─► (volver) /dashboard/menu      ← HUÉRFANA
│  ├─ Inventario        /dashboard/inventory
│  ├─ Equipo            /dashboard/settings/team
│  ├─ WhatsApp          /dashboard/settings/whatsapp
│  ├─ Impresión         /dashboard/settings/printing ─► /descargas/GastroOS-Impresion.zip
│  ├─ Configuración     /dashboard/settings/business
│  ├─ Auditoría         /dashboard/audit
│  └─ (sin enlace)      /dashboard/reports ─► (volver) /dashboard                         ← HUÉRFANA
│
└─ /admin ─► /admin/businesses  (header: Negocios · Dashboard · Cerrar sesión)
```

## 3. Visibilidad del menú por rol (según `NAV_ITEMS` + `permissions.ts`)

| Entrada | Ruta | Regla | OWNER | ADMIN | CASHIER | KITCHEN | INVENTORY |
|---|---|---|---|---|---|---|---|
| Inicio | /dashboard | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| Punto de Venta | /dashboard/pos | order:create | ✓ | ✓ | ✓ | — | — |
| Ordenes | /dashboard/orders | order:create | ✓ | ✓ | ✓ | — | — |
| Analítica | /dashboard/analytics | report:sales | ✓ | ✓ | — | — | — |
| Cocina | /dashboard/kitchen | order:change_status + kitchen_enabled | ✓ | ✓ | — | ✓ | — |
| Caja | /dashboard/cash | cash_register:open | ✓ | ✓ | ✓ | — | — |
| Menu | /dashboard/menu | product:create | ✓ | ✓ | — | — | — |
| Inventario | /dashboard/inventory | inventory:adjust | ✓ | ✓ | — | — | ✓ |
| Equipo | /dashboard/settings/team | ownerOnly | ✓ | — | — | — | — |
| WhatsApp | /dashboard/settings/whatsapp | ownerOnly | ✓ | — | — | — | — |
| Impresión | /dashboard/settings/printing | ownerOnly | ✓ | — | — | — | — |
| Configuración | /dashboard/settings/business | ownerOnly | ✓ | — | — | — | — |
| Auditoría | /dashboard/audit | ownerOnly | ✓ | — | — | — | — |

Los *overrides* de permisos por negocio (`hasPermission(role, perm, overrides)`) **no se aplican al menú**: `Sidebar` llama a `hasPermission(role, item.permission)` sin overrides, mientras que la configuración del negocio sí permite activarlos (inspección de código).

## 4. Problemas detectados

| # | Tipo | Hallazgo | Evidencia |
|---|---|---|---|
| N1 | Página huérfana | `/dashboard/reports` no tiene ningún enlace entrante; solo se llega escribiendo la URL | búsqueda de `"/dashboard/reports"` en `src/`: 0 resultados fuera de la página |
| N2 | Página huérfana | `/dashboard/menu/recipes` no tiene enlaces entrantes (la página sí enlaza de regreso a Menú) | idem |
| N3 | Enlace roto | `/register` enlaza `/terms` (nueva pestaña) pero el middleware lo redirige a `/login` sin sesión | verificado en ejecución: 307 → /login |
| N4 | Deep link ignorado | POS "Ver orden en detalle" → `/dashboard/orders?open=ID`; `orders/page.tsx` no lee `searchParams` | inspección de código |
| N5 | Duplicidad conceptual | "Analítica" (mes, por producto) y "Reportes" (7 días, finanzas) son dos pantallas de reportes separadas; solo una está en el menú | analytics/page.tsx, reports/page.tsx |
| N6 | Inconsistencia de rol | Auditoría: el menú la muestra solo al OWNER, la página admite OWNER y ADMIN | `Sidebar.tsx:153`, `audit/page.tsx:106` |
| N7 | Inconsistencia de rol | Impresión: menú solo OWNER; la página permite editar a OWNER y ADMIN | `Sidebar.tsx:151`, `printing/page.tsx:69` |
| N8 | Acceso por URL | 10 páginas sin guarda propia (pos, orders, analytics, kitchen, cash, menu, recipes, inventory, reports, plan) muestran su interfaz a cualquier rol que escriba la URL; los datos dependen de RLS | inspección de código |
| N9 | Difícil de encontrar | "Mi plan" solo se abre tocando el logo/inicial del negocio (cabecera de cuenta) o el banner; no está en el menú | `Sidebar.tsx` |
| N10 | Configuración fragmentada | 4 entradas de configuración sueltas en el menú principal + "Mi plan" aparte; sin agrupación | `NAV_ITEMS` |
| N11 | "Volver" inconsistente | `.back-link` vs `.breadcrumb-link`, textos "← Volver" vs icono; siempre a una ruta fija | audit, settings/*, recipes, reports |
| N12 | Sin 404 propio | URLs inexistentes → /login (sin sesión) o 404 genérico de Next (con sesión) | verificado sin sesión |
| N13 | Admin aislado | Desde /admin hay enlace a /dashboard, pero desde /dashboard no hay enlace a /admin (solo redirección si no hay membresía) | layouts |
| N14 | Navegación móvil del POS | En ≤768 px el POS usa pestañas inferiores fijas; además existe la barra superior global del drawer → dos barras de navegación simultáneas | `Sidebar.tsx`, `pos/page.tsx` |

## 5. Diagrama Mermaid de la navegación actual

```mermaid
flowchart TD
    ROOT["/"] -->|sin sesión| LOGIN["/login"]
    ROOT -->|con sesión| DASH["/dashboard"]

    subgraph Publicas
      LOGIN --> FORGOT["/forgot-password"]
      LOGIN --> REGISTER["/register"]
      REGISTER --> VERIFY["/register/verify"]
      VERIFY --> LOGIN
      REGISTER -.->|"enlace roto (sin sesión → /login)"| TERMS["/terms"]
      LOGIN -->|Google| CALLBACK["/auth/callback"]
      FORGOT -.->|correo| CALLBACK
    end

    CALLBACK -->|next| RESET["/reset-password"]
    CALLBACK -->|admin| ADMIN["/admin"]
    CALLBACK -->|resto| ONB["/onboarding"]
    RESET --> DASH
    ONB --> DASH
    LOGIN -->|login ok| DASH

    subgraph Guardas["Guardas del layout /dashboard"]
      DASH -.->|sin términos| TACC["/terms/accept"]
      DASH -.->|sin membresía| ONB
      DASH -.->|eliminado| BLOCK["/account/blocked"]
      DASH -.->|suspendido| SUSP["/account/suspended"]
      DASH -.->|sin plan activo| UPG["/billing/upgrade"]
    end
    TACC --> TERMS
    TACC --> DASH

    subgraph Sidebar["Menú lateral (filtrado por rol)"]
      DASH --> POS["/dashboard/pos"]
      DASH --> ORD["/dashboard/orders"]
      DASH --> ANA["/dashboard/analytics"]
      DASH --> KIT["/dashboard/kitchen"]
      DASH --> CASH["/dashboard/cash"]
      DASH --> MENU["/dashboard/menu"]
      DASH --> INV["/dashboard/inventory"]
      DASH --> TEAM["/dashboard/settings/team"]
      DASH --> WA["/dashboard/settings/whatsapp"]
      DASH --> PRN["/dashboard/settings/printing"]
      DASH --> BIZ["/dashboard/settings/business"]
      DASH --> AUD["/dashboard/audit"]
      DASH --> PLAN["/dashboard/settings/plan"]
    end

    POS -->|sin turno| CASH
    POS -.->|"?open= ignorado"| ORD
    RECIPES["/dashboard/menu/recipes (huérfana)"] --> MENU
    REPORTS["/dashboard/reports (huérfana)"] --> DASH

    ADMIN --> ABIZ["/admin/businesses"]
    ABIZ --> DASH
```
