# 09 — Auditoría responsive

> Commit `f27d3d1`. Dos tipos de evidencia, siempre separados:
> - **[EJECUCIÓN]** Capturas reales de un build de producción local (`next start`, Supabase ficticio, sin sesión) con Microsoft Edge headless. Anchos ≥ 768 px con ventana del tamaño exacto; **390 y 360 px dentro de un `iframe` del ancho exacto**, porque Edge headless no achica la ventana por debajo de unos 500 px (las primeras capturas móviles directas mostraban un desbordamiento falso y se descartaron).
> - **[CÓDIGO]** Deducciones a partir de las reglas `@media` de `globals.css`, CSS Modules y estilos en línea. **No** se pudo ejecutar el dashboard con sesión: no se usaron credenciales ni datos de producción.

## 1. Breakpoints existentes

| Media query | Familias de clases afectadas |
|---|---|
| `(max-width: 768px)` ×15 | auth, login, dashboard, sidebar/mobile, pos, menu, inventory, analytics, audit, team, member, role, recipes, reports, kds, modal, form, pay, done, status, toggle, page, products, grid |
| `(min-width: 769px)` ×3 | auth, btn, cash, form, grid, modal, movement, page, pos, product |
| `(min-width: 769px) and (max-width: 1180px)` | **solo POS** (+ category, product, order, main, btn) |
| `(max-width: 480px)` ×5 | btn, cash, cw, done, payment |
| `(max-width: 640px)` ×2 | plan |
| `(min-width: 768px)` ×1 | menu |
| `(min-width: 1200px)` | grid, kds |
| `(max-width: 768px) and (max-height: 700px)` | auth/login (pantallas bajas) |
| `(hover: none)` | sidebar, POS (tarjetas) |
| `print` | ticket y corte de caja |
| CSS Modules | impresión (2), WhatsApp (3) |
| admin.css | 768 y 600 |

**Conclusión:** hay un salto binario 768/769 px. Entre 769 y 1180 px (tablets en horizontal y laptops pequeñas) **solo el POS** tiene ajustes; el resto usa el diseño de escritorio. Caja solo se adapta a ≤480 px; Plan a ≤640 px.

## 2. Pantallas públicas — resultados comprobados **[EJECUCIÓN]**

Capturas en `capturas/publicas/<pantalla>_<ancho>x<alto>.png` (28 archivos).

| Pantalla | 1920×1080 | 1440×900 | 1366×768 | 1024×768 | 768×1024 | 390×844 | 360×780 |
|---|---|---|---|---|---|---|---|
| /login | OK (split 50/50; formulario de 420 px en una mitad de 960 px, mucho aire) | OK | OK (justo) | OK | OK (sin hero; tarjeta centrada; mitad inferior vacía) | OK | OK |
| /register | OK | OK | **Cortado**: el bloque superior ("GastroOS / Crea tu cuenta gratis") y el borde inferior quedan fuera y **no hay scroll** (`.login-split{height:100vh;overflow:hidden}` + `.login-form-side{align-items:center;overflow:hidden}`) | **Cortado** (igual; afecta al iPad en horizontal) | OK | OK | OK |
| /register/verify | OK (tarjeta centrada) | OK | OK | OK | OK | OK | OK |
| /forgot-password | OK | OK | OK | OK | OK | OK | OK |

Observaciones adicionales comprobadas:
- En Safari de iPad la altura útil es menor que la de la captura (barras del navegador), así que el corte del registro será **mayor** en el dispositivo real. Login (formulario más corto) queda al límite.
- En 1920 px el formulario ocupa ~22 % del ancho; el hero ocupa la mitad con una foto que muestra la marca de otro restaurante.

## 3. Pantallas privadas — análisis por código **[CÓDIGO]**

| Pantalla | 1920/1440 | 1366 | 1024 (tablet horizontal) | 768 (tablet vertical) | 390/360 (móvil) |
|---|---|---|---|---|---|
| Shell (Sidebar) | 60 px + hover a 220 px | igual | 60 px sin expansión en táctil (`hover:none`), solo iconos; lista con scroll | Cambia a header superior de 56 px + drawer | Igual que 768 |
| Inicio | Rejilla de 4 KPI | OK | OK | Reglas `dashboard` ≤768 (apila) | Apilado |
| POS | `1.5fr 420px 340px` | Catálogo estrecho (~450 px) | `1fr 400px 280px`, tamaños grandes, categorías en lista | **Pestañas inferiores** (catálogo/orden/cuentas) a pantalla completa; header global arriba → 2 barras | Igual; modales de cobro/confirmación como hoja inferior a una columna |
| Órdenes | Lista + modales | OK | OK | Modales `align-items:flex-end` (hoja inferior) | Lista simple; 26 estilos en línea no adaptan |
| Analítica | Tabla 4 columnas | OK | OK | Reglas `analytics` (1 columna de tarjetas) | **Tabla sin variante móvil** → probable scroll horizontal |
| Cocina | Rejilla de comandas (`kds` ≥1200 más columnas) | OK | `height:100vh` dentro de un `main` con padding → **desborda verticalmente** | Header en línea sin adaptación | Comandas apiladas; estilos en línea fijos |
| Caja | Tarjetas centradas | OK | OK | **Sin reglas entre 481 y 768 px** | ≤480 px ajusta `cash`/`cw` |
| Menú | Header + chips + filas | OK | OK | Reglas `menu` ≤768 | Chips con scroll; filas compactas |
| Recetas | 2 columnas | OK | OK | Reglas `recipes` ≤768 (apila) | Apilado |
| Inventario | Tarjetas | OK | OK | Reglas `inventory` ≤768 (4 definiciones de `.inventory-*` compiten) | Acciones en fila; riesgo de botones pequeños |
| Reportes | Rejilla 2 col + top 10 | OK | OK | Reglas `reports` | Barras diarias comprimidas; estilos en línea en tarjetas |
| Auditoría | Tabla | OK | OK | **Lista móvil** (`desktop-only/mobile-only`) | OK — la mejor adaptada |
| Equipo | Tabla 4 col | OK | OK | Reglas parciales (`member`, `role`) | **Tabla sin variante móvil** → probable desbordamiento |
| WhatsApp / Impresión | Tarjetas + tablas en `tableWrap` | OK | OK | CSS Module: 2–3 media queries | `tableWrap` con scroll horizontal |
| Config. negocio / Plan | Tarjetas | OK | OK | Plan ≤640 | OK |
| Admin | Tarjetas + drawer | OK | OK | admin.css 768/600 | Drawer a pantalla completa (probable) |
| Cuenta suspendida / plan vencido / bloqueada | Tarjeta centrada | OK | OK | styled-jsx con 2 media (upgrade); suspended sin media | Tarjetas de plan apiladas (upgrade) |

## 4. Problemas responsive transversales

| # | Problema | Tipo | Evidencia |
|---|---|---|---|
| R1 | Registro cortado sin scroll en alturas ≤ ~800 px | **[EJECUCIÓN]** | `register_1366x768.png`, `register_1024x768.png` |
| R2 | Tramo 769–1180 px sin diseño propio fuera del POS | [CÓDIGO] | media queries |
| R3 | Tablas sin versión móvil (Analítica, Equipo) | [CÓDIGO] | `analytics-table`, `team-table` |
| R4 | Cocina con `height:100vh` en línea dentro del layout con padding | [CÓDIGO] | `kitchen/page.tsx:253` |
| R5 | Uso de `100vh` en 26 líneas de `globals.css`; solo POS/Sidebar usan `--app-h` (altura real en iOS) | [CÓDIGO] | `globals.css` |
| R6 | 260 estilos en línea que ninguna media query puede adaptar | [CÓDIGO] | `inventario-rutas.json` |
| R7 | Zoom deshabilitado (`userScalable:false`, `maximumScale:1`) | [CÓDIGO] | `src/app/layout.tsx` |
| R8 | Dos barras de navegación en el POS móvil (header global + pestañas) | [CÓDIGO] | Sidebar + POS |
| R9 | Caja sin reglas entre 481 y 768 px | [CÓDIGO] | media queries |
| R10 | Safari 12 (iPad mini 2): flex `gap` cubierto por el plugin solo cuando `display:flex` y `gap` están en la misma regla CSS; los `gap` en estilos en línea (Cocina, Reportes, Órdenes) no tienen respaldo | [CÓDIGO] | `postcss/legacy-safari.cjs` |

## 5. Pantallas no verificadas visualmente y motivo

Todas las rutas bajo `/dashboard`, `/admin`, `/onboarding`, `/terms`, `/terms/accept`, `/reset-password`, `/account/*` y `/billing/upgrade` (26 de 30 páginas) requieren sesión con un negocio real. Verificarlas exigiría credenciales de producción o crear datos, lo que está fuera de las reglas de esta fase. Para una fase siguiente se recomienda un entorno de pruebas con un negocio semilla por rol (OWNER, ADMIN, CASHIER, KITCHEN, INVENTORY) y un admin de plataforma, y capturas con un navegador con emulación de dispositivo (p. ej. Playwright, que no está instalado y no se instaló sin autorización).
