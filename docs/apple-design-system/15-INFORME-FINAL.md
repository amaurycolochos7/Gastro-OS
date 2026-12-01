# 15 · Informe final

Rama `redesign/apple-design-system`, **publicada en `main` y desplegada el 30-nov-2026** con
autorización del usuario. Sin migraciones de base de datos.

## Implementado
- Sistema de diseño completo: tokens, fundamentos, 8 archivos de componentes (~50 componentes),
  layouts de panel/acceso/estado/lectura, capa de compatibilidad para CSS heredado.
- **30 páginas** + 4 páginas de error nuevas + ~25 modales/paneles migrados (ver `12-MATRIZ-DE-COBERTURA.md`).
- Modelo único de navegación por roles (incluye overrides de permisos); 3 páginas huérfanas enlazadas.
- POS: búsqueda global sin acentos, alta rápida, atajos `/`, Ctrl/⌘+K, F2.
- Cocina: reescrita, compatible con el audio de iOS 12.
- Administración de plataforma con la identidad principal.
- Skill `gastroos-apple-design` + `CLAUDE.md`/`AGENTS.md`; scripts de QA y normalización.

## Defectos preexistentes corregidos
| Defecto | Dónde |
|---|---|
| Error 500 cuando el negocio fue eliminado | layout del panel |
| Bucle infinito de consultas | Analítica |
| `AudioContext` rompía Cocina en iOS 12 | Cocina |
| Formulario recortado en pantallas bajas | Registro |
| `?open=` ignorado | Órdenes |
| `alert()` nativos | Órdenes, Caja |
| Menú ignoraba permisos personalizados; 3 páginas sin enlace; 2 ocultas a quien podía usarlas | Navegación |
| "Cambiar rol" abría con el rol equivocado | Equipo |
| "Invitación reenviada" sin enviar nada | Equipo |
| Cantidad de receta guardada en cada tecla | Recetas |
| `.single()` frágil con varias membresías | Mi plan |
| Errores de guardado silenciosos | Menú, Recetas, Inventario, Equipo |
| Aviso de novedades prometía impresión automática | Panel |
| Cabecera de admin con título invisible y "Salir" cortado en 390 px | Admin |
| `AlertDialog`: Esc confirmaba en lugar de cancelar (encontrado por pruebas) | Sistema |
| Doble carga al abrir (dos efectos llamaban a la misma consulta) | Admin · Negocios |
| Tras una acción, el detalle volvía a la primera pestaña | Admin · Negocios |
| El corte de caja no mostraba confirmación ni permitía imprimir el ticket | Caja |
| Ticket de corte con "GastroOS Business" / "Cajero Actual" (S3) | Caja |
| Movimientos de inventario no atómicos (S2) | Inventario |
| Endpoint de pruebas publicado (S1) | API |
| "1 productos" | POS |

## Verificado (con evidencia)
| Verificación | Resultado |
|---|---|
| `tsc --noEmit` | 0 errores |
| `next build --webpack` | correcto |
| `check-compat.cjs` (Safari 12) | 79 chunks JS + 6 CSS, 0 problemas |
| `qa-check.cjs --strict` | 0 bloqueantes (0 diálogos nativos, 0 variables sin definir, 0 emojis) |
| ESLint (app) | 15 errores / 17 avisos, todos preexistentes (base 34 / 22) |
| Capturas | 280 pantallas, 8 anchos, 12 cuentas: 0 desbordamientos, 0 errores de página |
| Pruebas funcionales | 15 / 15 |
| Tamaños | JS raíz igual (179.9 KB); CSS 34.0 → 33.9 KB; JS total 465.5 → 472.5 KB |
| Matriz | 26 Verificado · 3 Implementado (verificación real pendiente) · 2 No aplica |

## Pendiente
- Prueba en iPad mini 2 físico (iOS 12), impresión física, WhatsApp real, cierre de caja completo,
  lector de pantalla (V1–V6).
- Reducir el CSS heredado del POS/Caja en `globals.css`.
- 13 errores de ESLint preexistentes (orden de declaración en cargas iniciales de Caja, POS, Inicio y estados de cuenta).

## Bloqueado / requiere autorización
- Ninguno de los hallazgos S1–S4 sigue abierto: S4 se aplicó en producción el 30-nov-2026 (incluye
  revocar EXECUTE a `anon`).

## Criterios de aceptación (§42)
| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Todas las rutas consideradas | ✔ | Matriz: 31 filas (30 páginas + errores) |
| 2 | Páginas con interfaz usan el sistema | ✔ | Matriz; `admin/businesses` con estilos normalizados (marcado propio pendiente) |
| 3 | Sin módulos aislados | ✔ | styled-jsx y CSS en cadena eliminados; admin migrado |
| 4 | Admin comparte identidad | ✔ | Barra del sistema, tokens, iconos |
| 5 | Componentes equivalentes centralizados | ✔ | `04-COMPONENTES.md` (límite, interruptores, soporte, modales) |
| 6 | POS más rápido de usar | ✔ | Búsqueda global, alta rápida, atajos (F01–F03) |
| 7 | Cocina sin bloqueo por audio | ✔ en código y Edge | Falta iPad físico (V1) |
| 8 | Registro en pantallas bajas | ✔ | F15 |
| 9 | Modales coherentes | ✔ | `Modal`/`AlertDialog`/`Drawer` |
| 10 | Notificaciones consistentes | ✔ | `useToast` |
| 11 | Navegación respeta roles | ✔ | F11 |
| 12 | Formularios accesibles | ✔ | `FormField`, F09 |
| 13 | Responsive comprobado | ✔ | 280 capturas |
| 14 | Flujos comerciales conservados | ✔ | F03–F07, F12; lógica sin cambios |
| 15 | Contratos de impresión | ✔ | Archivos de impresión sin cambios; impresión física pendiente (V2) |
| 16 | Integración WhatsApp | ✔ | Endpoints/plantillas sin cambios; prueba real pendiente (V3) |
| 17 | Compatibilidad Safari 12 | ✔ estática | `check-compat` 0 problemas; falta dispositivo (V1) |
| 18 | Compilación satisfactoria | ✔ | build + tsc |
| 19 | Pruebas pendientes documentadas | ✔ | `14-RIESGOS-Y-PENDIENTES.md` |
| 20 | Skill permanente | ✔ | `.claude/skills/gastroos-apple-design` |

## Valoración
Consistencia visual y de interacción: **8.5/10** (admin ya migrado al sistema). Lo que falta para 9:
terminar de retirar el CSS heredado del POS/Caja y validar en el iPad físico.
No se asigna una calificación mayor sin esas evidencias.

## Para publicar (cuando se autorice)
1. Rebase sobre `main` (posibles conflictos en `pos/page.tsx` y `globals.css`; los scripts de normalización son reejecutables).
2. `npm run build` · `check-compat` · `qa-check --strict` · pruebas funcionales en local.
3. Prueba manual en el iPad A1489 (login, POS, cobro, Cocina con sonido, impresión).
4. Merge a `main` → autodeploy de Dokploy.

## Actualización 30-nov-2026 — POS: voz, WhatsApp, direcciones y ticket
| Cambio | Detalle | Prueba |
|---|---|---|
| Dictar pedido | Botón «Dictar» en Nueva orden (y «Dictar pedido» en Productos en teléfono). Voz del navegador (Chrome/Edge/Android, iOS 14.5+); sin ella, micrófono del teclado o texto. Intérprete propio contra el menú (`src/lib/pos/voice-order.ts`): productos, cantidades, notas por unidad («una sin cebolla, la otra sin piña»), servicio, nombre, mesa, teléfono, dirección y referencia, «paga con». Vista previa editable; nada se guarda hasta «Pasar a la orden». Sin servidor ni costo. | `unit/voice.test.ts` 11/11 · `e2e/pos-features.cjs` · `e2e/voice-mobile.cjs` |
| WhatsApp de la cuenta | El botón abre un menú: «Enviar resumen» o «Preguntar con cuánto paga» (solo a domicilio). El resumen automático al crear la orden ya existía (trigger `enqueue_wa_for_order`). | `pos-features` (sin bot local → aviso claro) |
| Direcciones guardadas | 2 más recientes + «Ver todas (N)» en ventana. | `pos-features` |
| «Paga con» | Solo a domicilio (para llevar se paga al recoger). | `pos-features` |
| Tarjeta en iPad | Los íconos bajan de fila: «Retomar» completo. | `pos-features` (22 tarjetas) |
| Ticket | Categoría abreviada si el nombre no la dice («Hamb. Grande», «Frappe Gansito»); ESC/POS y navegador más compactos con el mismo tamaño de letra (80 mm: ~26 líneas en un domicilio de 4 productos). | `unit/il.test.ts` 12/12 · `unit/ticket.test.ts` |

Pruebas unitarias: `node --import ./scripts/design-system/unit/register.mjs scripts/design-system/unit/voice.test.ts`.

### Dictado: grabación + transcripción en el servidor (30-nov-2026)
Edge (Android) y Safari no traen reconocimiento de voz integrado, así que el dictado no pedía el permiso
del micrófono. Ahora la página **graba el audio** (MediaRecorder: pide permiso en Edge, Safari, Chrome,
Android e iOS 14.3+) y lo transcribe `/api/pos/voice` con el **Whisper de AquíCompras** del mismo VPS
(decisión del usuario: reusar en vez de otro servicio). El menú del negocio va como vocabulario.
- Infra: `aquicompras-whisper` conectado también a `dokploy-network`; GastroOS con `WHISPER_URL` y
  `WHISPER_TOKEN` (Dokploy; respaldo de variables en `/root/backups`). **Si AquíCompras se vuelve a
  desplegar, hay que reconectar la red** (`docker network connect dokploy-network aquicompras-whisper`).
- Medido en producción: 21 s de audio → 7 s (12 s si el modelo estaba descargado); webm del navegador → OK.
- Sin grabadora (iPad iOS 12): se escribe el pedido. Pruebas: `e2e/voice-record.cjs` (micrófono simulado).

### Dictado con IA (1-dic-2026)
Paso 2 del dictado: `/api/pos/voice/parse` manda lo transcrito y el menú (códigos P1…Pn) a OpenAI con
JSON Schema estricto (solo productos del menú). Modelo `gpt-4.1` (`OPENAI_MODEL`), clave de JW Reminders
copiada por el usuario a las variables de GastroOS. Si no hay clave o falla, el navegador usa el intérprete
local (`voice-order.ts`). Comparación con 3 dictados difíciles (`e2e/ai-probe.cjs`): gpt-4.1, gpt-4o y
gpt-4.1-mini aciertan todo; gpt-4o-mini y gpt-5.4(-mini/-nano) fallaron cantidades o teléfono. Prueba de la
pantalla: `e2e/voice-ai.cjs`.
