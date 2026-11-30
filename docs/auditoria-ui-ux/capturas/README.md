# Capturas — evidencia visual

**Entorno:** build de producción del commit `f27d3d1` en un worktree aislado (`next build --webpack` + `next start`, puerto local), con Supabase **ficticio** (`http://127.0.0.1:9`, clave `dummy`): no se usaron datos ni credenciales reales y no se generaron operaciones. Navegador: Microsoft Edge headless (Windows).

**Método por ancho:**
- 1920, 1440, 1366, 1024 y 768 px: ventana del tamaño exacto.
- 390 y 360 px: página cargada dentro de un `<iframe>` del ancho exacto y recortada, porque Edge headless no reduce la ventana por debajo de unos 500 px (las capturas directas mostraban un desbordamiento falso y se reemplazaron).

## `publicas/` (28 archivos)

| Pantalla | Ruta | Archivos |
|---|---|---|
| Iniciar sesión | `/login` | `login_{1920x1080,1440x900,1366x768,1024x768,768x1024,390x844,360x780}.png` |
| Registro | `/register` | `register_{…}.png` — **ver 1366x768 y 1024x768: formulario cortado sin scroll** |
| Verifica tu correo | `/register/verify` | `register-verify_{…}.png` |
| Recuperar contraseña | `/forgot-password` | `forgot-password_{…}.png` |

## Pantallas no capturadas y motivo

| Rutas | Motivo |
|---|---|
| `/dashboard/*` (16), `/admin/*` (2), `/onboarding`, `/reset-password`, `/terms/accept`, `/account/blocked`, `/account/suspended`, `/billing/upgrade` | Requieren sesión con un negocio real (y en algunos casos un estado específico de suscripción). Capturarlas exigía credenciales o datos de producción, prohibido en esta fase. Sin sesión, el servidor redirige a `/login` (comprobado con HTTP 307). |
| `/terms` | Redirige a `/login` sin sesión (defecto documentado), así que la captura sería idéntica a la del login. |
| Modales y estados internos | Dependen de las pantallas anteriores. Las maquetas del modal de cobro y de "Venta completada" con el CSS real se revisaron en sesiones de desarrollo previas, pero no forman parte de esta evidencia. |

**Recomendación para completar la evidencia:** entorno de pruebas con un negocio semilla por rol (OWNER, ADMIN, CASHIER, KITCHEN, INVENTORY), un administrador de plataforma, negocios en estado suspendido, vencido y eliminado, y un navegador con emulación de dispositivos (p. ej. Playwright, no instalado en este equipo).
