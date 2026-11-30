# Componentes (src/components/ui)

Importa desde `@/components/ui` o el archivo concreto. Todos son de cliente salvo
`button-class.ts` (usable en componentes de servidor) e `Icon`.

## Botones — `Button.tsx`
```tsx
<Button variant="primary" size="lg" leadingIcon="plus" loading={saving}>Guardar</Button>
<IconButton icon="trash" label="Eliminar Coca-Cola" variant="plain" className="is-danger" />
<ButtonLink href="/dashboard/pos" variant="secondary">Nueva venta</ButtonLink>
```
Variantes: primary (una por vista), secondary, tinted, plain (enlaces/acciones terciarias),
danger, danger-tinted, success, neutral. Tamaños sm 32 · md 40 · lg 48 · xl 56. `loading` bloquea
doble envío. `buttonClass({...})` para `<a>` externos.

## Formularios — `Field.tsx`
```tsx
<form className="ui-form" onSubmit={…}>
  <FormField label="Nombre" htmlFor="x" hint="Ayuda" error={err} optional>
    <Input id="x" value={v} onChange={…} data-autofocus />
  </FormField>
  <div className="ui-form-row">…dos campos…</div>
</form>
```
`Input` admite `leadingIcon`, `prefix`, `trailing`, `size="lg"`, `invalid`. `CurrencyInput` solo
acepta dígitos y punto. `SearchInput` + `normalizeSearch()` buscan sin acentos. `Switch` exige
`label` accesible. `SegmentedControl` para 2–4 opciones excluyentes.

## Datos — `Data.tsx`
- `DataTable<T>({ columns, rows, rowKey, onRowClick, renderMobile, empty, footer, caption })`:
  tabla en escritorio; con `renderMobile` se vuelve lista en ≤ 768 px.
- `ListGroup` + `ListRow({ title, subtitle, value, trailing, leading, icon, href|onClick, chevron })`.
- `StatCard({ label, value, hint, href })` dentro de `.ui-stat-grid` (2 columnas en teléfono).
- `KeyValue`, `Chips` (filtros con conteo), `Tabs`, `Toolbar` (+ `.ui-toolbar__search`), `Pagination`, `Avatar`, `Card`/`CardHeader`.

## Estados — `Feedback.tsx`
`LoadingState`, `Skeleton`, `EmptyState({ icon, title, description, actions, compact })`,
`ErrorState({ onRetry })`, `InlineAlert({ tone, title, action })`, `Badge({ tone, dot })`,
`StatusIndicator({ tone: ok|warn|error|info|neutral })`, `ProgressBar({ value, max, label, usage })`,
`Steps({ steps, current })`.

## Capas — `Overlay.tsx`
- `Modal({ open, onClose, title, description, size, footer, dismissable, hideClose, critical })`:
  hoja inferior en teléfono; foco atrapado; Esc; `[data-autofocus]` recibe el foco inicial.
- `AlertDialog` para confirmaciones (o `useDialog().confirm({ title, message, confirmText, variant })`).
- `Drawer` para detalle lateral (Órdenes, Auditoría).
- Envío con Enter dentro de un `Modal`: `<form>` + `<button type="submit" hidden />`.

## Avisos — `Toast.tsx`
`const toast = useToast(); toast.success('Producto creado')`. Errores duran 6 s. Requiere
`ToastProvider` (ya está en el layout del dashboard y del admin).

## Iconos — `Icon.tsx`
`<Icon name="printer" size={16|18|20|24|28|32|40} />`. ~80 nombres (`IconName`). Si falta uno,
agrégalo al mapa `P` con trazo 1.75 en rejilla de 24. Nunca emojis.

## Composición de página
```tsx
<Page width="default|narrow|wide">
  <PageHeader title="Inventario" subtitle="5 artículos" back={{ href, label }} actions={…} />
  <Section title="…" description="…">…</Section>
</Page>
```

## Otros compartidos
- `components/layout/AccountStatus.tsx` — pantallas de estado (cuenta, error, verificación).
- `components/LimitReachedModal.tsx` — aviso de límite del plan.
- `lib/context/DialogContext.tsx` — `useDialog()` sobre `AlertDialog`.
