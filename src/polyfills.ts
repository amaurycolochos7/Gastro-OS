/**
 * Polyfills para navegadores antiguos (iPad mini 2 / iOS 12 → Safari 12).
 *
 * Se inyecta como PRIMER módulo del entry "main-app" del cliente (ver
 * next.config.ts), así corre antes que React, el router de Next y Supabase.
 * Cada polyfill de core-js sólo se instala si la API no existe, así que en
 * navegadores modernos no cambia nada.
 */
import 'core-js/stable/global-this'
import 'core-js/stable/queue-microtask'
import 'core-js/stable/structured-clone' // usado por el router de Next (Safari 15.4+)
import 'core-js/stable/promise/all-settled'
import 'core-js/stable/promise/any'
import 'core-js/stable/aggregate-error'
import 'core-js/stable/promise/with-resolvers'
import 'core-js/stable/string/replace-all'
import 'core-js/stable/string/match-all'
import 'core-js/stable/array/at'
import 'core-js/stable/array/find-last'
import 'core-js/stable/array/find-last-index'
import 'core-js/stable/array/flat'
import 'core-js/stable/array/flat-map'
import 'core-js/stable/object/has-own'
import 'core-js/stable/object/from-entries'
import 'core-js/stable/object/group-by'
import 'core-js/stable/map/group-by'

// React (Flight) hace `x instanceof BigInt64Array`; en Safari < 15 no existe
// y lanzaría ReferenceError. Un constructor vacío hace que instanceof dé false.
const g = globalThis as unknown as Record<string, unknown>
if (typeof g.BigInt64Array === 'undefined') g.BigInt64Array = function BigInt64Array() {}
if (typeof g.BigUint64Array === 'undefined') g.BigUint64Array = function BigUint64Array() {}
