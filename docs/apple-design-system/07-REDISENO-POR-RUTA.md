# 07 · Rediseño por ruta

Lógica de datos, RPCs, cálculos e impresión **sin cambios** salvo donde se indica "corrección".

## Acceso y cuenta
| Ruta | Cambios |
|---|---|
| `/login` | `AuthHeroLayout`, Google + correo, mostrar/ocultar contraseña, errores de Supabase traducidos (`lib/auth-errors.ts`). |
| `/register` | Mismo layout; requisitos de contraseña en vivo; enlace a Términos (ahora pública). **Corrección**: el formulario ya no se recorta en pantallas bajas. |
| `/register/verify` | `AccountStatus` ("Revisa tu correo"). |
| `/forgot-password`, `/reset-password` | Mismo layout y componentes; mensajes claros. |
| `/onboarding` | Asistente por pasos (`Steps`, `.choice`) sin emojis; misma RPC `create_business_and_owner_membership`. |
| `/terms` | Plantilla de lectura; **pública por coincidencia exacta**. |
| `/terms/accept` | `AccountStatus`; misma escritura en `profiles`. |
| `/account/blocked`, `/account/suspended` | `AccountStatus` (sin styled-jsx ni estilos en línea); sondeo de reactivación intacto. |
| `/billing/upgrade` | `AccountStatus` + opciones de plan con precios **tal cual de la base**; sondeo intacto. |
| `not-found`, `error`, `global-error`, `dashboard/error` | **Nuevas**; sin detalles técnicos, con referencia (`digest`). |

## Operación
| Ruta | Cambios |
|---|---|
| `/dashboard` | Centro de control: accesos rápidos e indicadores filtrados por rol, aviso del plan, consultas en paralelo, esqueletos. |
| `/dashboard/pos` | Búsqueda sin acentos en todo el catálogo, chips, mosaicos con alta rápida + personalizar, atajos `/`, Ctrl/⌘+K, F2; modales de personalizar y cancelar con `Modal`; límite con `LimitReachedModal`; iconos en lugar de emojis; plural en cuentas. Pantallas de cobro y "Venta completada" rediseñadas en la fase previa. |
| `/dashboard/orders` | Búsqueda, filtro de estado, "Cargar más", tabla/lista, detalle en `Drawer`, motivo con `Textarea`. **Corrección**: `?open=` se respeta (validado por negocio); `alert()` → toast. |
| `/dashboard/kitchen` | Reescrita: fondo oscuro, prioridad por tiempo, verbos claros. **Corrección**: `AudioContext` compatible con iOS 12 (antes podía romper la pantalla). |
| `/dashboard/cash` | Estilo plano, iconos del sistema en el asistente de cierre, "Corte realizado" y detalle de movimiento con `Modal`. **Corrección**: 3 `alert()` → toast/diálogo. |

## Catálogo
| Ruta | Cambios |
|---|---|
| `/dashboard/menu` | Búsqueda, chips por categoría, lista con editar/eliminar, gestión de categorías en un solo modal, enlace a Recetas, errores visibles. |
| `/dashboard/menu/recipes` | Lista + detalle; la cantidad se guarda al salir del campo (**corrección**: antes escribía en cada tecla); aviso honesto de alcance (ver riesgos). |
| `/dashboard/inventory` | Indicadores (artículos, bajo, agotado), búsqueda, filtros, movimiento con tipo conmutable y vista previa del nuevo stock. Escritura idéntica (no atómica, documentado). |

## Análisis
| Ruta | Cambios |
|---|---|
| `/dashboard/analytics` | Indicadores + tabla con participación. **Corrección**: bucle infinito de consultas. |
| `/dashboard/reports` | Indicadores, barras por día, gastos por categoría, top 10; aviso operativo sin emoji. |
| `/dashboard/audit` | Filtros, tabla/lista, detalle en `Drawer` con "Datos técnicos" plegables; copiar con respaldo si el portapapeles falla. |

## Configuración
| Ruta | Cambios |
|---|---|
| `/dashboard/settings/business` | Lista de ajustes con `Switch`, reversión si falla, confirmación y refresco del menú. |
| `/dashboard/settings/team` | Tabla/lista, formularios con `FormField`. **Correcciones**: "Cambiar rol" abría con el rol equivocado; "Reenviar" decía "Invitación reenviada" sin enviar nada. |
| `/dashboard/settings/whatsapp` | Secciones Conexión / Avisos / Historial; `Switch` y `DataTable` del sistema; endpoints, plantillas y sondeos intactos. |
| `/dashboard/settings/printing` | Secciones Estado / Instalación / Diseño del ticket / Historial; mismos endpoints y vista previa. |
| `/dashboard/settings/plan` | Tarjeta del plan + uso con `ProgressBar`. **Corrección**: el negocio sale del contexto (antes `.single()` sobre membresías fallaba con varias). |

## Plataforma
| Ruta | Cambios |
|---|---|
| `/admin`, `/admin/businesses` | Barra clara del sistema (título visible, usable en 390 px), salir con `AlertDialog`, iconos en lugar de emojis, colores a tokens. Lógica intacta. |
| `/` | Redirección; sin interfaz. |
