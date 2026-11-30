# Navegación y roles

Fuente única: `src/lib/navigation.ts`.

- `NAV_GROUPS`: grupos y elementos `{ href, label, short, icon, rule, kitchenOnly, navRoles }`.
- Reglas: `{ kind: 'all' }`, `{ kind: 'permission', permission }` (usa `hasPermission` con los
  `permission_overrides` del negocio) o `{ kind: 'roles', roles }`.
- `canSee(item, { role, kitchenEnabled, overrides })`, `visibleGroups(ctx, isPlatformAdmin)`,
  `navItemFor(pathname)`, `ROLE_LABEL`, `WORKSPACE_ROUTES`.

La navegación **no autoriza**: oculta lo que el rol no usa. Las páginas y RLS siguen validando.

## Al agregar una ruta
1. Añade el elemento a `NAV_GROUPS` con su regla (o déjala fuera si no va en el menú).
2. La página no repite la regla: `RequireAccess` ya la aplica.
3. Si la ruta aparece en accesos rápidos o tarjetas del Inicio, filtra con `canSee`.
4. Icono del mapa `Icon`, etiqueta corta (`short`) para el riel si la larga no cabe.

## Accesos rápidos e indicadores
`src/app/dashboard/page.tsx` filtra accesos y `StatCard` con `canSee`; nunca muestra cifras de
ventas a roles sin `report:sales` u `order:create`.
