# Bot de WhatsApp de GastroOS

Copia del bot de Forbice (`BarberSistem/services/whatsapp-bot`): `whatsapp-web.js` + Chromium, varias sesiones
(una por negocio: `gastro_<business_id>`), vinculación **solo con código de 8 letras**, sin QR.
El bot no conoce la base de datos: la app de Next.js le habla por HTTP con `x-api-key`.

```
POS (orden con teléfono) ─► Supabase: trigger encola en wa_outbox
                                         │
Next.js: worker (src/lib/whatsapp/worker.ts) reclama 1 por 1 ─► este bot ─► WhatsApp del cliente
```

## Desplegar en Dokploy (servicio aparte, en el mismo VPS)

Todo vive en el mismo servidor de Dokploy: la app GastroOS, el Supabase self-hosted (`infra/supabase`)
y este bot. No se usa Supabase Cloud.

1. **Aplicación nueva** con este repo, *Build path* `services/whatsapp-bot`, Dockerfile `Dockerfile`.
2. **Volumen persistente** montado en `/app/data`. Ahí viven las sesiones: sin volumen, cada despliegue
   obliga a vincular otra vez.
3. **Variables:**
   - `WHATSAPP_BOT_API_KEY`: una clave larga y aleatoria (la misma en la app).
   - `RESTORE_SESSION_KEYS=auto`
   - `MAX_SESSIONS`: cuántos negocios a la vez (cada uno es un Chromium de ~300-400 MB; por defecto 8).
4. **No publicar dominio ni puerto**: solo la app lo llama, por la red interna.

En la app de Next.js (GastroOS) agregar:

- `WHATSAPP_BOT_URL=http://<app-name-del-bot>:3002` — el *App Name* interno que Dokploy le pone al
  servicio (ambos quedan en la red `dokploy-network`, así que se ven por ese nombre).
- `WHATSAPP_BOT_API_KEY=<la misma clave>`
- `SUPABASE_SERVICE_ROLE_KEY`: la `SERVICE_ROLE_KEY` del Supabase self-hosted (la app ya la usa para crear
  miembros del equipo). `NEXT_PUBLIC_SUPABASE_URL` ya apunta al Kong del stack.

Y correr una vez `supabase/whatsapp.sql` contra el Postgres del stack self-hosted (Studio o `psql` en el
contenedor `db`, ver el encabezado del archivo) **antes** de desplegar la app: el POS guarda columnas
nuevas en `orders`.

Memoria: cada WhatsApp conectado abre un Chromium (~300-400 MB) en el mismo VPS que la app y la base.
Ajusta `MAX_SESSIONS` a lo que aguante el servidor.

## Probar en local

```
cd services/whatsapp-bot
npm install
cp .env.example .env      # pon la misma WHATSAPP_BOT_API_KEY que en el .env.local de la app
npm run dev               # usa el Chrome/Edge instalado (ver .puppeteerrc.cjs)
```

Diagnóstico (con `x-api-key`): `GET /debug`, `GET /events?lines=200`, `GET /sessions/<key>/status`.
