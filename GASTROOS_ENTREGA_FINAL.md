# GastroOS — Entrega final

**Fecha:** 16 de diciembre de 2026 · **Rama:** `hardening/candidato-local` (desde `main` 55d96b2) · **Sin push, merge ni despliegue.**

## Veredicto

**Candidato local, todavía no listo para producción.** Los hallazgos críticos R1 y R2 quedan cerrados y probados en el entorno local. Faltan pruebas que solo se pueden hacer con acceso real (servidor, base de producción, iPad, impresoras) y hay decisiones de negocio pendientes (sección 8).

**Importante:** si R1 y R2 existen en producción como en el repositorio, hoy siguen abiertos. Conviene aplicar la migración pronto.

Se modificaron autenticación, RLS, RPC, esquema, estados de orden, inventario y pagos (zonas protegidas por `CLAUDE.md`); el encargo lo autoriza.

## 1. Qué cambia para quien usa el sistema

- Cobrar antes de preparar ya no quita la comanda de Cocina.
- Una cuenta entregada sin cobrar sigue visible en el punto de venta.
- Una venta ya cobrada no vuelve a ofrecer «Cobrar».
- Con productos sin enviar, «Cobrar» avisa en lugar de descartarlos.
- Agregar productos regresa la comanda a Cocina, marcada «Nuevo» y con aviso sonoro.
- Cocina muestra sus errores y avisa si otro dispositivo ya cambió la comanda.
- Cancelar y descontar respetan permisos. Hay un permiso nuevo de descuento en Ajustes del negocio.
- Un empleado desactivado pierde todo acceso y ve el motivo. No se le manda a crear un negocio. Se le puede reactivar.

### Cambios de comportamiento que hay que avisar al equipo

- Los cajeros de **negocios nuevos** no pueden descontar hasta que el dueño lo permita. En los existentes lo conservan.
- Un cajero sin permiso de cancelar ya no puede hacerlo por ninguna vía.
- En Equipo, «Desactivar» sustituye a eliminar: la cuenta no se borra, su correo sigue ocupado y no cuenta para el límite del plan.
- Las cuentas eliminadas antes con la versión anterior no cambian.

## 2. Cambios por fase

| Fase | Resultado | Archivos principales |
|---|---|---|
| 1. Línea base | Hecha | `docker/local/*`, `tests/db/*`, `tests/db/linea-base.txt` |
| 2. Seguridad y reglas | Hecha, salvo lo de la sección 7 | `supabase/hardening.sql`, `hardening-rollback.sql`, `src/lib/offline/pos-ops.ts`, `src/lib/auth/*`, `api/team/members/[id]`, `api/auth/phone-login` |
| 3. Experiencia y navegación | **Parcial** | `dashboard/pos`, `dashboard/kitchen`, `dashboard/settings/team`, `account/disabled` |
| 4. Rendimiento y arquitectura | **Solo medición** | `tests/perf/measure.cjs` |
| 5. Validación | Hecha en local | `tests/e2e/*` |

**Fase 3, lo que no se hizo:** no se rediseñó la navegación ni hay pantalla de inicio por rol, el componente del POS (unas 2 400 líneas) no se dividió y quedan iconos SVG sueltos.

### Decisiones de arquitectura

- Las reglas se hacen cumplir en la base (políticas restrictivas por rol y disparadores), no solo en la interfaz.
- Pago y preparación son cosas distintas: `orders.paid_total` e `is_paid` las calcula la base. Con cocina activa, cobrar no cambia el estado.
- La venta se crea con una sola RPC atómica e idempotente (`pos_create_order`). Los totales los recalcula la base.
- Anular o reembolsar un pago cancela la orden solo si no queda otro vigente.
- Se puede vender al precio anterior durante 48 h después de cambiarlo, para las ventas hechas sin internet.
- La migración admite las ventas directas de la app anterior, para poder migrar antes de desplegar.
- Canales en vivo: se unen con la sesión ya puesta. Había una carrera, también en `main`, que a veces dejaba Cocina sin actualizaciones.
- No se usó Rust: no se midió ningún cuello de botella que lo justifique.

## 3. Hallazgos originales

«BD» = `tests/db`; «E2E» = `tests/e2e`. Los identificadores son los de `GASTROOS_PROJECT_DISCOVERY.md`.

| Id | Hallazgo | Estado | Evidencia |
|---|---|---|---|
| R1 | Alta propia en cualquier negocio | Corregido | BD R1 |
| R2 | `folio_sequences` abierta | Corregido | BD R2 |
| R3 | Cualquier miembro edita negocio, precios, órdenes y pagos | Corregido | BD R3 |
| R4 | Cancelar y descontar sin permiso | Corregido | BD R4, E2E sin permiso |
| R5 | La base acepta precios y totales del dispositivo | Corregido (con la tolerancia de 48 h) | BD R5 |
| R6 | Sesión copiada en `localStorage` | **No atendido** | Decisión previa por el iPad |
| R7 | Límites de intentos en memoria | **No atendido** | Supone una sola instancia |
| F1 | Cuenta entregada sin cobrar desaparece | Corregido | BD F1, E2E |
| F2 | Cobrar quita la comanda de Cocina | Corregido | BD F2, E2E |
| F3 | Venta cobrada ofrece «Cobrar» | Corregido | E2E venta directa |
| F4 | «Cobrar» descarta productos sin enviar | Corregido | E2E |
| F5 | Lo agregado tras el primer pago no descuenta inventario | Corregido | BD F5 |
| F6 | Anular un pago cancela toda la orden | Corregido | BD F6 |
| F7 | «Día» distinto para el tope de ventas | **Parcial:** la base usa el día de México; `limits.ts` sigue con el del dispositivo | Revisión de código |
| F8 | La venta se guarda a medias | Corregido | BD F8, E2E sin internet |
| F9 | Gana la última escritura | **Parcial:** una cancelada no revive y Cocina avanza solo desde el estado esperado; no hay control de versión general | BD F9 |
| Nuevo | Empleado desactivado conservaba acceso | Corregido | `disabled.test.mjs`, `disabled.cjs` |

## 4. Resultados

| Comprobación | Resultado |
|---|---|
| BD sobre el esquema de `main` (línea base) | 5 de 24 pasan, 19 fallan |
| BD con la migración, base recién creada | **33 de 33** |
| E2E `flows.cjs` | **12 de 12** (una corrida previa dio 11 de 12 por la espera de navegación de la propia prueba, ya corregida) |
| E2E `disabled.cjs` | **6 de 6** |
| Migración sobre datos existentes; aplicar, revertir y reaplicar | Conteos iguales, 0 saldos descuadrados |
| `tsc --noEmit` | Sin errores |
| Lint de `src` | 24 problemas (7 errores), los mismos que en la línea base |
| QA de diseño `--strict` | Sin bloqueantes |
| Unitarias (`il`, `schedule`, `voice`, `ticket`, dictado real) | Pasan |
| `services/print-agent` | 39 de 39. Una corrida anterior tuvo 1 fallo que no se repitió ni se identificó |
| Build y compatibilidad Safari 12 | Correcto, 0 problemas |
| Imagen Docker construida y arrancada en local | `/login`, `/sw.js` y `precache.json` responden 200; la imagen no lleva archivos `.env` |

### Rendimiento (local, CPU 4 veces más lenta, 40 órdenes abiertas, mediana de 7)

| Medida | `main` | Candidato |
|---|---|---|
| Carga del POS | 1 686 ms | 1 866 ms |
| Carga de Cocina | 1 611 ms | 1 665 ms |
| Peticiones de datos POS / Cocina | 15 / 2 | 16 / 4 |
| Datos de Cocina | 77 KB | 146 KB |
| Toque en producto | 11 ms | 14 ms |
| Cambio en vivo visible, POS | 772 ms | 878 ms |
| Cambio en vivo visible, Cocina | 642 ms | 925 ms |

**No hay mejora de velocidad.** Las cargas varían unos ±200 ms entre corridas. El cambio en vivo de Cocina osciló entre corridas (hasta unos 1 000 ms en ambas versiones), así que no se puede descartar que sea algo más lento. Las peticiones y datos extra de Cocina sí son reales: recarga al reconectar para no perder cambios y comprueba el acceso.

## 5. Migración

**Archivo:** `supabase/hardening.sql`, después de todas las anteriores. Es una sola transacción y se puede repetir. El orden completo está en `BASE_SQL` de `docker/local/env.mjs`.

### Antes de aplicar

1. Respaldo completo (`pg_dump -Fc`) y, aparte, `pg_dump --schema-only`. Probar que el respaldo restaura en otra base.
2. Confirmar que las 22 migraciones anteriores están aplicadas y comparar políticas y permisos reales con el repositorio.
3. **Ensayar sobre una copia de la base real.** Aquí solo se probó con datos ficticios.
4. Aplicar fuera de horario: agrega columnas calculadas a `orders`, lo que reescribe y bloquea la tabla.
5. Anotar conteos de órdenes, pagos e inventario para compararlos después.

### Aplicar

```bash
psql -v ON_ERROR_STOP=1 -f supabase/hardening.sql
```

Usar el mismo rol con el que se aplicaron las anteriores. Después: comparar los conteos y verificar que no haya órdenes cuyo `paid_total` difiera de la suma de sus pagos vigentes.

### Restaurar

Si la migración falla, la transacción no deja cambios. Si falla algo después, ver la sección 6.

## 6. Despliegue y reversión (propuesta, sin probar en el servidor)

`main` se despliega solo. **No fusionar la rama antes de migrar.**

1. Cumplir los pasos de «Antes de aplicar».
2. Aplicar `hardening.sql`. La app actual sigue registrando ventas directas (10 de 10 en la prueba). Aun así, hacer el siguiente paso enseguida: con la app anterior, algunas acciones que la base ahora rechaza fallarán.
3. Fusionar a `main` y dejar que Dokploy construya.
4. Verificar en producción:
   - `/login`, `/sw.js` y `precache.json` responden.
   - Una venta de prueba cobrada llega a Cocina y se actualiza en vivo en dos dispositivos.
   - Un pedido de WhatsApp y del menú web entra al POS.
   - La impresión funciona.
   - Un cajero sin permiso no ve cancelar ni descuento.
   - Un usuario desactivado ve el aviso.
5. Confirmar que los iPad cargaron la versión nueva (una pantalla abierta puede seguir con la anterior).

### Variables (solo nombres)

- **De construcción:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- **De ejecución:** `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_BOT_URL`, `WHATSAPP_BOT_API_KEY`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BOT_MODEL`, `OPENAI_TRANSCRIBE_MODEL`, `WHISPER_URL`, `WHISPER_TOKEN`, `CHATBOT_INBOUND_URL`, `WA_WORKER`, `PORT`.

No se agregó ninguna variable nueva.

### Reversión

1. **Primero la app:** volver al despliegue anterior en Dokploy. La app nueva no funciona sin la migración.
2. **Después, solo si hace falta, la base:** `psql -v ON_ERROR_STOP=1 -f supabase/hardening-rollback.sql`.

Advertencias:

- La reversa **reabre R1, R2 y los demás huecos**.
- Borra las columnas calculadas. Se reconstruyen al reaplicar; no se pierden ventas.
- Los usuarios desactivados siguen marcados, pero vuelven a poder leer por API.
- Se probó contra el esquema del repositorio. Si producción difiere, usar el `--schema-only` guardado.
- Restaurar el respaldo completo **pierde las ventas hechas después de él**. Es el último recurso.
- Las ventas guardadas sin conexión en un dispositivo no deben borrarse: subirlas antes de desplegar o revertir.

## 7. Riesgos que quedan

- **`change_business_plan`:** el dueño puede subirse de plan sin pagar. Sin decisión; no se cambió.
- R6, R7, F7 y F9 como se indica en la sección 3.
- Una venta hecha sin internet que se suba más de 48 h después de bajar o subir un precio puede ser rechazada si quedó por debajo de la carta.
- No se probó carga con muchos usuarios simultáneos.
- El acceso sin conexión de un usuario desactivado dura hasta que el dispositivo vuelve a conectarse. Las ventas sin subir se conservan a propósito.

### Criterios para aprobar producción

- Migración ensayada sobre una copia real, sin descuadres.
- Las comprobaciones de la sección 8 hechas.
- Respaldo restaurado al menos una vez.
- Verificación del paso 4 completa.

## 8. Requiere tu aprobación o acceso real

1. Aprobar fusión, migración en producción y horario.
2. Aprobar los cambios de comportamiento de la sección 1.
3. Decidir sobre `change_business_plan`.
4. Revisar en Hostinger/Dokploy: variables, proxy, recursos, respaldos.
5. Comparar la base de producción con el repositorio.
6. Probar en iPad mini 2 (iOS 12) y los demás dispositivos.
7. Probar impresoras y agente de impresión.
8. Probar WhatsApp real y el inicio de sesión con Google.

## Entorno local

Ver `GASTROOS_AVANCE.md`. Usa el proyecto Docker `gastro-cand`, solo en `127.0.0.1`, con datos ficticios.
