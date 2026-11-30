# 13 · Rendimiento

Medición: `gzip` de los archivos del build (`.next/static`), misma máquina, antes (base `main`) y después.

| Métrica | Antes | Después | Comentario |
|---|---|---|---|
| JS raíz (main + framework + polyfills) | 179.9 KB | **179.9 KB** | sin cambio |
| CSS total | 34.0 KB | **33.9 KB** | sistema nuevo completo y aun así menor: 932 reglas muertas eliminadas |
| JS total (todas las rutas) | 465.5 KB | **472.5 KB** | +7 KB por el sistema de diseño, 4 páginas de error nuevas y la API `whatsapp/resend` |
| Chunk compartido `gastro-ui` | — | 11.0 KB | componentes de UI descargados una vez y cacheados |

Primer intento: los componentes de UI quedaban por debajo del umbral de `splitChunks` y se
duplicaban en cada página (JS total 562 KB). Se agregó un `cacheGroup` en `next.config.ts` que los
agrupa en `gastro-ui` (sin tocar la configuración de Safari 12).

## Mejoras de carga en pantallas
- Inicio: consultas en paralelo (`Promise.all`).
- Analítica: se eliminó un bucle infinito de consultas (el rango del mes estaba en las dependencias).
- Recetas: la cantidad se guarda al salir del campo (antes una escritura + recarga por tecla).
- Mi plan: consultas en paralelo; negocio del contexto.
- Sin descarga de fuentes web (`next/font` Inter eliminado; tipografía del sistema).

## Archivos
`globals.css`: 200 KB → 83 KB (sin cambios visibles: comparación por píxeles de 70 capturas, solo
difieren relojes de tiempo transcurrido).
