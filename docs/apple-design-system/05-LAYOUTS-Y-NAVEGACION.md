# 05 · Layouts y navegación

## Modelo de navegación (`src/lib/navigation.ts`)
| Grupo | Elemento | Regla |
|---|---|---|
| General | Inicio | todos |
| Operación | Punto de venta, Órdenes | permiso `order:create` |
| | Cocina | `order:change_status` y cocina activada |
| | Caja | `cash_register:open` |
| Catálogo | Menú | `product:create` |
| | Recetas | `recipe:edit` (antes huérfana: sin enlace) |
| | Inventario | `inventory:adjust` |
| Análisis | Analítica, Reportes | `report:sales` (Reportes antes huérfana) |
| | Auditoría | OWNER, ADMIN (antes solo OWNER en el menú) |
| Configuración | Negocio, Equipo, WhatsApp | OWNER |
| | Impresión | OWNER, ADMIN (antes solo OWNER en el menú) |
| | Mi plan | todos pueden abrirla; en el menú solo OWNER (antes huérfana) |
| — | Administración | administradores de plataforma |

Correcciones: el menú ignoraba `permission_overrides` (ahora usa `hasPermission` con ellos);
tres páginas no tenían enlace; dos eran accesibles pero ocultas para quien sí podía usarlas.

## Shell
| Ancho | Navegación |
|---|---|
| ≥ 1181 px | Barra lateral de 248 px, grupos con encabezado, pie compacto (pantalla completa, contraer, salir) |
| 769–1180 px | Riel de 76 px con etiquetas cortas (Vender, Menú…) |
| ≤ 768 px | Barra superior con negocio + cajón con el mismo modelo |

El elemento activo lleva `aria-current="page"` y se desplaza a la vista si el menú es más alto que
la pantalla. POS y Cocina ocupan el área completa (`app-main--workspace`).

## Plantillas
- **Página**: `Page` + `PageHeader` (título, subtítulo, volver, acciones) + `Section`.
- **Acceso**: `AuthHeroLayout` (panel de marca liso + formulario con scroll natural).
- **Estados de cuenta / error**: `AccountStatus`.
- **Lectura**: `.reading` (Términos).
- **Admin**: barra clara `.admin-header` + contenido de `admin.css` normalizado.

## Rutas públicas
`/login`, `/register`, `/forgot-password`, `/auth/callback`, `/api/*` y ahora **`/terms` (coincidencia
exacta)**, enlazada desde el registro. `/terms/accept` sigue protegida (guarda la aceptación).
