# 14 — Inventario de API

> Commit `f27d3d1`. Todos son *route handlers* de Next (`src/app/api/**/route.ts` y `src/app/auth/callback/route.ts`). El middleware deja pasar `/api/*` sin sesión: **cada ruta valida por su cuenta**.

**Totales:** 21 endpoints (método + ruta) en 19 archivos.

| ID | Método | Ruta | Archivo | Función | Autenticación | Líneas |
|---|---|---|---|---|---|---|
| A01 | POST | `/api/print/agent-key` | `src/app/api/print/agent-key/route.ts` | Genera clave del agente (dueño/admin) | Sesión + requireMember + isAdmin | 34 |
| A02 | DELETE | `/api/print/agent-key` | `src/app/api/print/agent-key/route.ts` | Revoca agente | Sesión + requireMember + isAdmin | 34 |
| A03 | GET | `/api/print/jobs` | `src/app/api/print/jobs/route.ts` | Últimos trabajos de impresión | Sesión + requireMember | 21 |
| A04 | POST | `/api/print/jobs/[id]/cancel` | `src/app/api/print/jobs/[id]/cancel/route.ts` | Cancela trabajo pendiente | Sesión + requireMember | 19 |
| A05 | POST | `/api/print/jobs/[id]/reprint` | `src/app/api/print/jobs/[id]/reprint/route.ts` | Reencola copia | Sesión + requireMember | 24 |
| A06 | POST | `/api/print/orders/[orderId]/ticket` | `src/app/api/print/orders/[orderId]/ticket/route.ts` | Encola ticket de una orden | Sesión + requireMember | 53 |
| A07 | GET | `/api/print/sample` | `src/app/api/print/sample/route.ts` | Vista previa de texto del ticket | Sesión + requireMember | 22 |
| A08 | GET | `/api/print/settings` | `src/app/api/print/settings/route.ts` | Ajustes + agente + cola | Sesión + requireMember | 41 |
| A09 | PUT | `/api/print/settings` | `src/app/api/print/settings/route.ts` | Guarda ajustes | Sesión + requireMember + isAdmin | 41 |
| A10 | POST | `/api/print/test` | `src/app/api/print/test/route.ts` | Ticket de prueba | Sesión + requireMember + isAdmin | 23 |
| A11 | POST | `/api/print-agent/jobs/[id]/result` | `src/app/api/print-agent/jobs/[id]/result/route.ts` | Agente reporta resultado | Header x-print-key | 43 |
| A12 | GET | `/api/print-agent/ping` | `src/app/api/print-agent/ping/route.ts` | Latido del agente | Header x-print-key | 14 |
| A13 | GET | `/api/print-agent/poll` | `src/app/api/print-agent/poll/route.ts` | Long-poll: reclama trabajo (hasta 10 s) | Header x-print-key | 63 |
| A14 | POST | `/api/team/create-member` | `src/app/api/team/create-member/route.ts` | Crea usuario empleado (service role) | Sesión (getUser) + dueño | 125 |
| A15 | GET | `/api/test-inventory` | `src/app/api/test-inventory/route.ts` | ENDPOINT DE PRUEBA: crea ítems de inventario "Test Item" | Cualquier usuario con sesión — riesgo | 100 |
| A16 | POST | `/api/whatsapp/logout` | `src/app/api/whatsapp/logout/route.ts` | Desvincula WhatsApp | requireOwner | 21 |
| A17 | POST | `/api/whatsapp/pair` | `src/app/api/whatsapp/pair/route.ts` | Pide código de vinculación | requireOwner | 31 |
| A18 | POST | `/api/whatsapp/retry` | `src/app/api/whatsapp/retry/route.ts` | Reintenta aviso fallido | requireOwner | 33 |
| A19 | GET | `/api/whatsapp/status` | `src/app/api/whatsapp/status/route.ts` | Estado del bot | requireOwner | 40 |
| A20 | POST | `/api/whatsapp/test` | `src/app/api/whatsapp/test/route.ts` | Mensaje de prueba | requireOwner | 32 |
| A21 | GET | `/auth/callback` | `src/app/auth/callback/route.ts` | Intercambio de código OAuth/correo | Público | 44 |

## Consumidores en la interfaz

| Endpoint | Pantallas que lo llaman |
|---|---|
| /api/print/settings, /api/print/jobs, /api/print/sample, /api/print/agent-key, /api/print/test, /api/print/jobs/[id]/* | /dashboard/settings/printing |
| /api/print/orders/[orderId]/ticket (vía `lib/print/client.ts`) | /dashboard/pos, /dashboard/orders |
| /api/print/settings (vía `fetchAutoPrint`) | /dashboard/pos |
| /api/team/create-member | /dashboard/settings/team |
| /api/whatsapp/* | /dashboard/settings/whatsapp |
| /api/print-agent/* | Solo el agente de Windows (`services/print-agent`) |
| /api/test-inventory | Ninguna (endpoint de prueba expuesto) |

## Observaciones

1. **`/api/test-inventory`** crea registros reales (`Test Item <timestamp>`) y movimientos en el inventario del negocio de cualquier usuario autenticado que lo llame. Es un resto de desarrollo; debe retirarse o protegerse antes del rediseño (riesgo, no de diseño).
2. Autenticación heterogénea: `requireMember` (impresión, JWT local), `requireOwner` (WhatsApp, `getUser`), `getUser` directo (equipo, test), clave de agente (`x-print-key`).
3. La API no expone CRUD de negocio (productos, órdenes, caja…): esas operaciones se hacen **directamente desde el navegador** contra Supabase. Un rediseño de pantallas no necesita tocar la API, pero cualquier refactor de datos sí tocaría las páginas.
4. `/api/print-agent/poll` hace long-polling (hasta 10 s); el contrato es compartido con agentes instalados: no modificar sin versionar.
