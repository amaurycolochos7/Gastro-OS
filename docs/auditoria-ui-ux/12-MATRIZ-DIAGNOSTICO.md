# 12 — Matriz de diagnóstico por pantalla

> Escala 1–10. En **Calidad visual, Usabilidad, Consistencia, Responsive, Accesibilidad y Reutilización**, 10 = excelente. En **Complejidad de rediseño** y **Riesgo funcional**, 10 = muy alto. Las notas de pantallas privadas se basan en código (**[C]**); las públicas, además, en capturas (**[V]**). Las redirecciones puras (`/`, `/admin`, `/auth/callback`) no se evalúan.

| # | Pantalla | Visual | Usab. | Consist. | Resp. | Acces. | Reutil. | Complej. | Riesgo | Prioridad | Justificación (evidencias) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | /dashboard/pos [C] | 7 | 6 | 4 | 7 | 3 | 3 | **10** | **10** | **Crítica** | Núcleo comercial; 1 665 líneas, 49 estados, 5 modales, 3 sistemas de botón; sin búsqueda ni teclado; modal por producto; tablet ya ajustada |
| 2 | /dashboard/kitchen [C] | 4 | 5 | 2 | 3 | 3 | 2 | 5 | 8 | **Crítica** | Falla en iOS 12 (AudioContext); 21 estilos en línea y 22 hex; `100vh` desborda; sin estado de error |
| 3 | /register [V] | 7 | 6 | 7 | **3** | 5 | 7 | 3 | 4 | **Crítica** | Cortado sin scroll a 1024×768 y 1366×768 (verificado); enlace a Términos roto |
| 4 | /dashboard/orders [C] | 4 | 4 | 4 | 5 | 3 | 4 | 6 | 9 | **Alta** | Notificaciones con `alert()` nativo (11); solo 50 órdenes sin filtros/búsqueda; jerga "Void/Refund"; deep link ignorado; reutiliza clases del catálogo |
| 5 | /dashboard/cash [C] | 7 | 7 | 5 | 4 | 4 | 4 | 7 | **10** | **Alta** | Buen asistente de cierre; `alert()` nativo ×3; sin reglas 481–768 px; documento impreso dependiente |
| 6 | /dashboard/inventory [C] | 5 | 4 | 4 | 5 | 4 | 5 | 5 | 8 | **Alta** | Sin búsqueda/filtros; `.inventory-*` definido 4 veces; stock no atómico |
| 7 | /dashboard/menu [C] | 6 | 5 | 4 | 6 | 4 | 4 | 5 | 6 | **Alta** | Modales propios `.menu-modal`; sin búsqueda; sin edición de categorías; no enlaza Recetas |
| 8 | Sidebar / shell (todas las privadas) [C] | 6 | 4 | 6 | 6 | 3 | 6 | 5 | 7 | **Alta** | 13 iconos sin texto en tablet; configuración fragmentada; Mi plan oculto; overrides no aplicados; dos barras en POS móvil |
| 9 | /dashboard (Inicio) [C] | 6 | 4 | 6 | 6 | 4 | 5 | 3 | 3 | **Alta** | KPIs no clicables; sin accesos rápidos; mismo contenido para todos los roles |
| 10 | /dashboard/reports [C] | 5 | 4 | 4 | 5 | 4 | 3 | 4 | 4 | **Alta** | Huérfana; periodo fijo; "Gastos" sin fuente; 11 estilos en línea |
| 11 | /dashboard/settings/team [C] | 6 | 6 | 5 | 3 | 4 | 5 | 4 | 7 | Media | Tabla sin versión móvil; cierre de modal distinto |
| 12 | /dashboard/analytics [C] | 5 | 5 | 4 | 4 | 4 | 3 | 3 | 3 | Media | Iconos de texto (`$ # *`); tabla sin móvil; solo mes actual |
| 13 | /dashboard/menu/recipes [C] | 5 | 5 | 5 | 6 | 4 | 5 | 3 | 6 | Media | Huérfana; modal sin `.modal-body` |
| 14 | /dashboard/settings/printing [C] | 7 | 7 | 4 | 6 | 5 | 3 | 5 | 8 | Media | CSS Module propio; buena vista previa; contrato con el agente |
| 15 | /dashboard/settings/whatsapp [C] | 7 | 7 | 4 | 6 | 6 | 3 | 5 | 5 | Media | CSS Module propio; `Switch` accesible pero local |
| 16 | /dashboard/audit [C] | 7 | 6 | 6 | **8** | 5 | 5 | 3 | 2 | Media | Única con tabla→lista móvil y paginación; menú/página con rol distinto |
| 17 | /dashboard/settings/business [C] | 5 | 5 | 4 | 6 | 4 | 4 | 2 | 6 | Media | Reutiliza `.team-page`; cambios sin confirmar |
| 18 | /dashboard/settings/plan [C] | 6 | 5 | 5 | 6 | 4 | 4 | 2 | 2 | Media | Oculta del menú; sin acción para cambiar de plan |
| 19 | /admin/businesses [C] | 7 | 6 | **2** | 5 | 4 | 3 | 7 | 8 | Media | Sistema visual paralelo (`admin.css`, `#6c5ce7`); 1 757 líneas; `confirm()` nativo |
| 20 | /billing/upgrade [C] | 6 | 5 | **2** | 5 | 4 | 2 | 3 | 5 | Media | styled-jsx con 46 hex y morado del admin frente al cliente |
| 21 | /terms [C+V] | 4 | 3 | 3 | 5 | 4 | 2 | 2 | 2 | Media | Inaccesible sin sesión; estilos en línea |
| 22 | /terms/accept [C] | 5 | 6 | 3 | 5 | 4 | 2 | 2 | 5 | Media | Estilos en línea; no reutiliza `.auth-card` |
| 23 | /onboarding [C] | 6 | 7 | 5 | 6 | 4 | 5 | 3 | 7 | Media | Asistente claro; layout distinto del split de acceso |
| 24 | /account/suspended [C] | 6 | 5 | 3 | 5 | 4 | 2 | 2 | 3 | Baja | styled-jsx; "dashboard falso" de fondo; sin contacto |
| 25 | /account/blocked [C] | 5 | 4 | 2 | 5 | 4 | 2 | 1 | 2 | Baja | Objeto `styles` en JS; sin contacto |
| 26 | /login [V] | 8 | 7 | 7 | 7 | 5 | 7 | 2 | 6 | Baja | Correcto en todos los anchos verificados; foto con marca ajena; errores en inglés |
| 27 | /forgot-password [V] | 8 | 7 | 7 | 8 | 5 | 7 | 1 | 3 | Baja | Correcto en todos los anchos verificados |
| 28 | /register/verify [V] | 7 | 7 | 5 | 8 | 5 | 4 | 1 | 1 | Baja | Correcto; layout distinto del resto del registro; 5 estilos en línea |
| 29 | /reset-password [C] | 7 | 7 | 7 | 7 | 5 | 7 | 1 | 5 | Baja | Mismo patrón que login |
| 30 | Carga del dashboard (`loading.tsx`) [C] | 6 | 7 | 5 | 8 | 4 | 6 | 1 | 1 | Baja | Spinner simple |

## Resumen por prioridad

| Prioridad | Pantallas |
|---|---|
| **Crítica** (3) | POS, Cocina, Registro |
| **Alta** (7) | Órdenes, Caja, Inventario, Menú, Sidebar/shell, Inicio, Reportes |
| **Media** (13) | Equipo, Analítica, Recetas, Impresión, WhatsApp, Auditoría, Config. negocio, Plan, Admin, Plan vencido, Términos, Aceptar términos, Onboarding |
| **Baja** (7) | Cuenta suspendida, Cuenta bloqueada, Login, Recuperar contraseña, Verificar correo, Nueva contraseña, Carga |

## Promedios (30 filas evaluadas, calculados)

| Criterio | Promedio | Lectura |
|---|---|---|
| Calidad visual | 6.0 | Aceptable, desigual entre módulos |
| Usabilidad | 5.5 | Flujos completos, faltan búsqueda, atajos y accesos rápidos |
| Consistencia | 4.5 | El punto más débil |
| Responsive | 5.6 | Bien en POS/Auditoría/acceso; débil en tablas, Caja y Cocina |
| Accesibilidad | 4.2 | Contraste, zoom bloqueado, `aria` escaso, sin teclado |
| Reutilización | 4.1 | Sin componentes base |
| Complejidad de rediseño | 3.5 | Mayoría sencilla; POS, Caja y Admin concentran la complejidad |
| Riesgo funcional | 5.2 | Concentrado en POS, Caja, Órdenes, Impresión e Inventario |
