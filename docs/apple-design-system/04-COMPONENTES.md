# 04 · Componentes

Código: `src/components/ui/` (barril `index.ts`). API y ejemplos:
`.claude/skills/gastroos-apple-design/references/components.md`.

| Archivo | Componentes | Reemplaza |
|---|---|---|
| `Icon.tsx` | `Icon` (~80 glifos, `IconName`) | SVG copiados en cada página y emojis |
| `Button.tsx` / `button-class.ts` | `Button`, `IconButton`, `ButtonLink`, `ButtonGroup`, `buttonClass` | `.btn*`, `.menu-btn*`, `.pos-*-btn`, `.upgrade-*` |
| `Field.tsx` | `FormField`, `Input`, `Textarea`, `Select`, `SearchInput`, `normalizeSearch`, `CurrencyInput`, `Checkbox`, `Switch`, `SegmentedControl`, `QuantityControl` | `.form-*`, `.menu-form-*`, `Switch` local de WhatsApp, `toggle-label` |
| `Overlay.tsx` | `Modal`, `AlertDialog`, `Drawer` (+ `useOverlay`) | `.modal-overlay` manuales (14 en POS, 5 en Caja, Menú, Recetas, Inventario, Equipo, Auditoría), `window.confirm` |
| `Toast.tsx` | `ToastProvider`, `useToast` | `alert()`, toasts propios de Órdenes |
| `Feedback.tsx` | `Spinner`, `LoadingState`, `Skeleton`, `EmptyState`, `ErrorState`, `InlineAlert`, `Badge`, `StatusIndicator`, `ProgressBar`, `Steps` | textos "Cargando…", cajas de aviso en línea, `.status-badge`, barras de uso |
| `Data.tsx` | `Card`, `CardHeader`, `StatCard`, `SectionHeader`, `ListGroup`, `ListRow`, `DataTable`, `Pagination`, `Toolbar`, `Chips`, `Tabs`, `Avatar`, `KeyValue`, `Divider` | tablas de Auditoría/Equipo/WhatsApp/Impresión, tarjetas de Reportes/Analítica/Inicio |
| `Page.tsx` | `Page`, `PageHeader`, `Section` | `.page-header`, `.back-link`, cabeceras propias por módulo |

## Componentes compartidos de aplicación
| Archivo | Uso |
|---|---|
| `components/layout/AppShell.tsx` | Barra lateral / riel / cajón por roles, pantalla completa, cierre de sesión |
| `components/layout/RequireAccess.tsx` | "No tienes acceso" según la regla de navegación |
| `components/layout/AccountStatus.tsx` | Estados de cuenta, verificación, 404, error |
| `components/LimitReachedModal.tsx` | Límite del plan (POS, Menú, Equipo) |
| `lib/context/DialogContext.tsx` | `useDialog().confirm/alert` sobre `AlertDialog` |
| `app/(auth)/components/AuthHeroLayout.tsx`, `PasswordToggle.tsx` | Acceso y onboarding |

## CSS del sistema
`src/styles/`: `tokens.css`, `foundations.css`, `components/{controls,overlays,feedback,data}.css`,
`layouts/{shell,auth}.css`, `legacy.css` (capa de compatibilidad para clases heredadas aún en uso),
`modules/{commerce,pages}.css` (composición por módulo, solo con tokens).

## Duplicados eliminados
- 3 modales de límite → `LimitReachedModal`.
- 2 interruptores (WhatsApp, Impresión) + checkboxes "toggle" → `Switch`.
- Número de soporte repetido en 3 pantallas → `lib/support.ts`.
- `globals.css`: 932 reglas sin uso eliminadas (200 KB → 83 KB).
