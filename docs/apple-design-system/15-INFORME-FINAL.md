# 15 · Informe final

Rama local `redesign/apple-design-system` (worktree aislado). **Sin push, sin merge a `main`, sin
despliegue.** Producción no se tocó.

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
- Migrar el marcado de `admin/businesses` a `DataTable`/`Modal`; reducir el CSS heredado del POS/Caja en `globals.css`.
- 15 errores de ESLint preexistentes.

## Bloqueado / requiere autorización
- Hallazgos S1 (endpoint `/api/test-inventory`), S2 (inventario no atómico desde la pantalla) y S3
  (corte de caja impreso con nombre fijo): fuera del alcance permitido (backend, inventario, impresión).
- Push/merge/despliegue: requieren autorización explícita.

## Criterios de aceptación (§42)
| # | Criterio | Estado | Evidencia |
|---|---|---|---|
| 1 | Todas las rutas consideradas | ✔ | Matriz: 31 filas (30 páginas + errores) |
| 2 | Páginas con interfaz usan el sistema | ✔ | Matriz; `admin/businesses` con estilos normalizados (marcado propio pendiente) |
| 3 | Sin módulos aislados | ◐ | styled-jsx y CSS en cadena eliminados; `admin/businesses` conserva marcado propio |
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
Consistencia visual y de interacción: **8/10**. Lo que falta para 9: migrar el marcado de
`admin/businesses`, terminar de retirar el CSS heredado del POS/Caja y validar en el iPad físico.
No se asigna una calificación mayor sin esas evidencias.

## Para publicar (cuando se autorice)
1. Rebase sobre `main` (posibles conflictos en `pos/page.tsx` y `globals.css`; los scripts de normalización son reejecutables).
2. `npm run build` · `check-compat` · `qa-check --strict` · pruebas funcionales en local.
3. Prueba manual en el iPad A1489 (login, POS, cobro, Cocina con sonido, impresión).
4. Merge a `main` → autodeploy de Dokploy.
