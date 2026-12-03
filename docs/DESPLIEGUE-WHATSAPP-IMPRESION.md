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

## Bot conversacional (supabase/chatbot.sql)

Orden: 1) respaldo (`pg_dump`), 2) `supabase/chatbot.sql` en la base, 3) empujar a `main` (se despliegan la app y el bot).

- **Qué hace:** contesta a quien escribe al WhatsApp del negocio (saluda, enseña el menú del día, junta el pedido). Al confirmar el cliente su resumen, el pedido llega al POS como solicitud (ver «Pedidos por WhatsApp» abajo).
- **Interruptor:** Ajustes → WhatsApp → Bot conversacional (viene APAGADO). Ahí mismo: domicilio, recoger, cambio, sugerir algo más, indicaciones, menú de hoy (apagar productos/categorías) y un probador sin mandar nada.
- **Entorno de la app:** usa `OPENAI_API_KEY` (la del dictado). Opcional `OPENAI_BOT_MODEL` (por defecto `gpt-4.1-mini`) y `CHATBOT_INBOUND_URL` (si no, el bot reenvía al nombre del contenedor del panel).
- **Cómo llegan los mensajes:** el bot SOLO reenvía de las sesiones que el panel marcó con el bot activo (`PUT /chatbot/flags`, cada minuto y al mover el interruptor; se guarda en el volumen del bot). Mensajes firmados con HMAC (`inbound-auth.ts`).
- **Que no se salga:** la IA responde con JSON de formato fijo y elige productos por código del menú de HOY; los precios, totales y el menú los escribe el servidor; revisión de cada respuesta (sin montos, enlaces ni hablar de la IA); filtros previos sin gastar tokens (técnico/manipulación/enlaces); fuera de tema = un aviso y luego silencio; topes por cliente (40/día) y por negocio (500/día).
- **Apagar de emergencia:** el interruptor en Ajustes, o `WA_WORKER=off` en la app (apaga también el worker de avisos).

## Pedidos por WhatsApp (supabase/wa-orders.sql)

Orden: 1) respaldo (`pg_dump`), 2) `supabase/wa-orders.sql` en la base (después de `chatbot.sql`, `whatsapp.sql` y `realtime.sql`), 3) empujar a `main`. **No empujar antes de migrar:** el POS lee `orders.source/wa_changed` y fallaría.

- **Flujo:** el cliente confirma su resumen → se guarda una solicitud en `wa_orders` (`pending`) → el POS (realtime) muestra una notificación tipo chat y suena cada 9 s hasta que se atiende → **Aceptar** (`POST /api/whatsapp/orders`) crea la orden normal (`orders` + `order_items`, `source='whatsapp'`) y avisa al cliente; **Rechazar** avisa y libera su chat.
- **Cambios después:** si el cliente agrega productos y confirma el nuevo resumen, se suman solos a la orden en la cola y se marca `orders.wa_changed` (el POS la pinta de otro color y suena un toque suave) hasta que el cajero la abre. Solo se aceptan productos nuevos; quitar o cambiar dirección/pago lo atiende una persona. Ventana: 90 min tras confirmar.
- **Ingredientes:** Ajustes → WhatsApp → Ingredientes (lista + categorías, p. ej. Hamburguesas). El bot pregunta «¿con todos los ingredientes o sin alguno?» y lo anota en la nota del producto.
- **Avisos al cliente:** a las órdenes de WhatsApp ya no se les manda el «resumen» al crearse (lo vio en el chat); «lista», «en camino» y el ticket final siguen igual (`enqueue_wa_for_order`).

## Audios, puntos para recoger y tiempo estimado (supabase/bot-pickup.sql)

Orden: respaldo, `supabase/bot-pickup.sql`, luego `main` (se despliegan la app **y el bot de WhatsApp**: la sesión se reconecta sola en ~1 min).

- **Audios:** el bot (services/whatsapp-bot) baja las notas de voz de las sesiones con el bot activo (máx. 90 s) y las manda firmadas al panel; el panel las transcribe con OpenAI (`gpt-4o-mini-transcribe`, ~1–2 s; `OPENAI_TRANSCRIBE_MODEL` para cambiarlo) y, si falla, con el Whisper del VPS (`WHISPER_URL`/`WHISPER_TOKEN`). El audio no se guarda. Después se trata como un mensaje de texto (mismos filtros y topes). Si no se entiende o es muy largo, se le pide al cliente que lo escriba.
- **Puntos para recoger:** Ajustes → WhatsApp → Puntos para recoger (nombre, cómo llegar y «abierto hoy»). El bot solo ofrece los abiertos; si todos están cerrados, no se recoge. Al aceptar un pedido para recoger, el cajero elige el punto en la misma ventana (o después, con «Falta avisar dónde recoger» en la orden); si solo hay uno abierto se avisa solo.
- **Tiempo estimado:** Ajustes → WhatsApp → «Tiempo que dice el bot» (por defecto 20 a 25 minutos). Solo lo dice si le preguntan.

