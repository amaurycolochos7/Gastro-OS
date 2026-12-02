# Despliegue: WhatsApp, impresión y Realtime

Todo corre en el VPS de Dokploy (187.77.11.79): la app, el Supabase self-hosted (`infra/supabase`) y el
bot de WhatsApp. **El orden importa**: si la app nueva sale antes que el SQL, el POS falla al crear órdenes
(guarda columnas nuevas en `orders`).

## 0. Respaldo de la base

```bash
docker ps --format '{{.Names}}' | grep -i db          # ubicar el contenedor del servicio `db` del stack
docker exec <contenedor-db> pg_dump -U postgres -d postgres -Fc > ~/gastroos-antes-whatsapp-$(date +%F).dump
```

## 1. Migraciones (idempotentes, se pueden repetir)

Desde la carpeta del repo en el VPS (o pegándolas en el SQL Editor del Studio del stack), **en este orden**:

```bash
docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/whatsapp.sql
docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/printing.sql
docker exec -i <contenedor-db> psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/realtime.sql
# Después (en este orden, cada uno depende del anterior):
#   supabase/delivery.sql · supabase/customers.sql · supabase/shift-close.sql
```

`shift-close.sql` (cierre de turno del cajero): agrega `cash_movements.kind` (sueldo del turno),
la tabla `staff_meals` (consumo del personal), reemplaza `get_cash_register_summary` y
`close_cash_register` (ahora con `p_payroll_amount`) y crea `wa_settings.report_phones` (a quién se
manda el reporte de cierre por WhatsApp). Es compatible con el código anterior: se aplica **antes** de
subir a `main`. Los destinatarios del reporte los configura el dueño en WhatsApp → "Reporte de cierre
de turno".

`realtime.sql` termina listando `orders` y `payments` en la publicación `supabase_realtime`.

## 2. Stack de Supabase (Compose en Dokploy, `infra/supabase/docker-compose.yml`)

Se agregó el servicio `realtime` (Kong ya lo enrutaba, pero el contenedor no existía).

1. Realtime reutiliza variables que ya existen: `SECRET_KEY_BASE`, `JWT_SECRET`, `JWT_JWKS`, `POSTGRES_*`.
   **`JWT_JWKS` es obligatoria y no puede ir vacía**: GoTrue firma las sesiones con la llave EC (ES256) de
   `JWT_KEYS`, y sin el JWKS Realtime queda "healthy" pero rechaza toda suscripción de usuarios con sesión
   (y si va vacía, Realtime truena al arrancar: `Jason.DecodeError`). Probado en local con llaves ES256.
2. Redeploy del compose. Debe quedar `realtime` en **healthy** (tarda ~20 s).
3. Prueba: en el POS, crear una orden desde otro dispositivo → aparece sin esperar 10 s.
   (La primera vez tras el deploy, Realtime crea su slot de replicación: los primeros segundos pueden perderse
   eventos; el POS y la Cocina siguen revisando cada 10 s como respaldo.)

## 3. Bot de WhatsApp (Application nueva en Dokploy)

- Repo: este. *Build path*: `services/whatsapp-bot`. Dockerfile: `Dockerfile`.
- **Volumen** persistente en `/app/data` (sesiones vinculadas; sin él hay que vincular tras cada deploy).
- Variables: `WHATSAPP_BOT_API_KEY` (larga y aleatoria: `openssl rand -hex 32`), `RESTORE_SESSION_KEYS=auto`,
  `MAX_SESSIONS` (cada número conectado ≈ 300–400 MB de RAM).
- Sin dominio ni puerto público: solo lo llama la app por la red interna `dokploy-network`.

## 4. App GastroOS

Variables nuevas:

| Variable | Valor |
|---|---|
| `WHATSAPP_BOT_URL` | `http://<App Name interno del bot>:3002` |
| `WHATSAPP_BOT_API_KEY` | la misma del bot |
| `SUPABASE_SERVICE_ROLE_KEY` | ya existe (la usa Equipo) — la del stack self-hosted |

Opcional: `WA_WORKER=off` apaga el envío automático sin tocar código.

Deploy. En los logs debe salir `[wa-worker] iniciado`.

## 5. Verificación en producción

- [ ] Menú **WhatsApp** → pedir código → vincular → «Conectado» → *Enviar prueba* llega.
- [ ] POS: pedido *Para llevar* con teléfono → llega el resumen; Cocina marca *Lista* → llega «está listo».
- [ ] POS: pedido *Domicilio* con teléfono → resumen; botón **Ya salió** → «va en camino».
- [ ] Pedido sin teléfono → no se manda nada (historial de WhatsApp sin fila).
- [ ] Menú **Impresión** → *Descargar programa* → en la PC de la impresora: `GastroOS-Impresion.exe`, pegar la clave,
      elegir impresora, prueba → el panel dice «Impresora conectada».
- [ ] Cobrar en el POS (desde el celular) → el ticket sale en la impresora.

## Lo que se probó antes de subir (stack local idéntico)

`schema.sql` + las 3 migraciones (dos veces cada una) sobre `supabase/postgres:17.6.1.136`; Realtime healthy y
eventos de `orders` a través de Kong; triggers de WhatsApp (resumen / listo / en camino / sin teléfono / teléfono
agregado después); RLS (el navegador no escribe `wa_outbox` ni ve `print_*`); worker contra un bot simulado
(enviados, número sin WhatsApp → «falló»); impresión de punta a punta con el agente real y con el `.exe`
empaquetado en modo archivo (ESC/POS, copias, efectivo/cambio, reimprimir, cancelar, clave revocada → 401);
`create-member` (401 sin sesión, 403 negocio ajeno, 400 rol OWNER, 200 caso normal); pantallas nuevas en Chrome sin
errores de JS y sin scroll horizontal en celular.
