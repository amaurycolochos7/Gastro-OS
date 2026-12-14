/* GastroOS · service worker: la app abre y funciona sin internet.
 * - Archivos de la app (/_next/static, con huella en el nombre): se guardan y se sirven del dispositivo.
 * - Pantallas (HTML): primero internet; si no hay (o tarda), la última copia guardada.
 * - /api y el servidor de datos: nunca se guardan aquí (los datos sin internet los maneja la app).
 * Sintaxis ES2017: también corre en Safari 12 (iPad mini 2). Sin ?. ni ??.
 */
var VERSION = 'v1'
var STATIC = 'gos-static-' + VERSION
var PAGES = 'gos-pages-' + VERSION
var ASSETS = 'gos-assets-' + VERSION
var API = 'gos-api-' + VERSION
var KEEP = [STATIC, PAGES, ASSETS, API]
/* Lecturas de /api que se guardan para ver la última información sin internet (solo consulta). */
var API_READS = ['/api/team/members', '/api/print/settings', '/api/print/jobs', '/api/whatsapp/status', '/api/whatsapp/bot']
var API_TIMEOUT_MS = 8000
var NAV_TIMEOUT_MS = 6000
var STATIC_MAX = 900

var OFFLINE_HTML = '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Sin conexión · GastroOS</title><style>' +
  'body{margin:0;font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif;background:#f5f5f7;color:#1d1d1f;' +
  'display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}' +
  '.c{max-width:380px;text-align:center}h1{font-size:22px;margin:0 0 8px}p{color:#6e6e73;line-height:1.45;margin:0 0 20px}' +
  'a{display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;font-weight:600;padding:14px 22px;border-radius:12px}' +
  '</style></head><body><div class="c"><h1>Sin conexión</h1>' +
  '<p>Esta pantalla necesita internet. El Punto de venta sí funciona sin conexión: ahí puedes tomar órdenes y cobrar, y todo se sube solo al volver el internet.</p>' +
  '<a href="/dashboard/pos">Abrir Punto de venta</a></div></body></html>'

self.addEventListener('install', function (event) {
  self.skipWaiting()
})

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k.indexOf('gos-') === 0 && KEEP.indexOf(k) < 0) return caches.delete(k)
        return null
      }))
    }).then(function () { return self.clients.claim() })
  )
})

function pageKey(url) {
  var u = new URL(url, self.location.origin)
  return u.origin + u.pathname
}

function isStatic(url) {
  return url.pathname.indexOf('/_next/static/') === 0
}

/** Referencias a archivos de la app dentro de un HTML o CSS (para guardarlos también). */
function staticRefs(text) {
  var out = []
  var seen = {}
  var re = /(?:\/_next\/)?static\/(?:chunks|css|media)\/[A-Za-z0-9_\-.\/~%[\]()@]+?\.(?:js|css|woff2?|ttf|png|svg|jpg|webp)/g
  var m
  while ((m = re.exec(text))) {
    var p = m[0].indexOf('/_next/') === 0 ? m[0] : '/_next/' + m[0]
    if (!seen[p]) { seen[p] = true; out.push(p) }
  }
  return out
}

function cacheStatic(urls) {
  return caches.open(STATIC).then(function (cache) {
    return Promise.all(urls.map(function (u) {
      return cache.match(u).then(function (hit) {
        if (hit) return null
        return fetch(u, { credentials: 'same-origin' }).then(function (res) {
          if (!res || res.status !== 200) return null
          var isCss = /\.css(\?|$)/.test(u)
          var copy = res.clone()
          return cache.put(u, res).then(function () {
            if (!isCss) return null
            return copy.text().then(function (css) { return cacheStatic(staticRefs(css)) })
          })
        }).catch(function () { return null })
      })
    }))
  })
}

function trimStatic() {
  return caches.open(STATIC).then(function (cache) {
    return cache.keys().then(function (keys) {
      if (keys.length <= STATIC_MAX) return null
      return Promise.all(keys.slice(0, keys.length - STATIC_MAX).map(function (k) { return cache.delete(k) }))
    })
  })
}

/** Guarda una pantalla y los archivos que usa. */
function cachePage(url) {
  return fetch(url, { credentials: 'same-origin', redirect: 'follow' }).then(function (res) {
    if (!res || res.status !== 200 || res.redirected || res.type !== 'basic') return null
    var ct = res.headers.get('content-type') || ''
    if (ct.indexOf('text/html') < 0) return null
    var copy = res.clone()
    return caches.open(PAGES).then(function (c) { return c.put(pageKey(url), res) })
      .then(function () { return copy.text() })
      .then(function (html) { return cacheStatic(staticRefs(html)) })
  }).catch(function () { return null })
}

/** Guarda TODOS los archivos de la app (la lista la genera el build en /_next/static/precache.json). */
function precacheAll() {
  return fetch('/_next/static/precache.json', { cache: 'no-store', credentials: 'same-origin' }).then(function (res) {
    if (!res || res.status !== 200) throw new Error('sin lista')
    return res.json()
  }).then(function (list) {
    var files = (list && Array.isArray(list.files)) ? list.files : []
    // En tandas: no saturar una tablet ni una conexión lenta.
    var batches = []
    for (var i = 0; i < files.length; i += 12) batches.push(files.slice(i, i + 12))
    return batches.reduce(function (chain, b) { return chain.then(function () { return cacheStatic(b) }) }, Promise.resolve())
      .then(function () { return caches.open(STATIC) })
      .then(function (cache) {
        return Promise.all(files.map(function (u) { return cache.match(u) })).then(function (hits) {
          var have = 0
          for (var k = 0; k < hits.length; k++) if (hits[k]) have++
          return { total: files.length, have: have }
        })
      })
  })
}

self.addEventListener('message', function (event) {
  var d = event.data || {}
  if (d.type === 'precache-all') {
    var reply = function (msg) {
      try { if (event.source && event.source.postMessage) event.source.postMessage(msg) } catch (e) { /* ignorar */ }
    }
    event.waitUntil(
      precacheAll().then(function (r) { return trimStatic().then(function () { reply({ type: 'precache-done', ok: r.have >= r.total, total: r.total, have: r.have }) }) })
        .catch(function () { reply({ type: 'precache-done', ok: false, total: 0, have: 0 }) })
    )
    return
  }
  if (d.type === 'cache-pages') {
    var pages = Array.isArray(d.pages) ? d.pages : []
    var assets = Array.isArray(d.assets) ? d.assets : []
    event.waitUntil(
      cacheStatic(assets.filter(function (u) { return u.indexOf('/_next/static/') === 0 }))
        .then(function () {
          // una por una: no saturar el servidor ni el teléfono
          return pages.reduce(function (chain, p) { return chain.then(function () { return cachePage(p) }) }, Promise.resolve())
        })
        .then(trimStatic)
        .then(function () {
          try { if (event.source && event.source.postMessage) event.source.postMessage({ type: 'pages-done' }) } catch (e) { /* ignorar */ }
        })
    )
  } else if (d.type === 'clear-pages') {
    event.waitUntil(Promise.all([caches.delete(PAGES), caches.delete(API)]))
  }
})

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error('timeout')) }, ms)
    promise.then(function (v) { clearTimeout(t); resolve(v) }, function (e) { clearTimeout(t); reject(e) })
  })
}

function offlineResponse() {
  return new Response(OFFLINE_HTML, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

/** Consulta de ajustes: primero la red; si no hay (o tarda), la última copia guardada. Sin copia, falla como siempre. */
function handleApiRead(event) {
  var req = event.request
  var key = pageKey(req.url) + new URL(req.url).search
  var network = fetch(req)
  var saved = network.then(function (res) {
    if (res && res.status === 200 && res.type === 'basic') {
      var copy = res.clone()
      caches.open(API).then(function (c) { return c.put(key, copy) }).catch(function () { return null })
    }
    return res
  })
  event.waitUntil(saved.catch(function () { return null }))
  return withTimeout(saved, API_TIMEOUT_MS).catch(function (err) {
    return caches.open(API).then(function (c) { return c.match(key) }).then(function (hit) {
      if (hit) return hit
      if (err && err.message === 'timeout') return saved
      throw err
    })
  })
}

function handleNavigation(event) {
  var req = event.request
  var key = pageKey(req.url)
  var network = fetch(req)
  var saved = network.then(function (res) {
    if (res && res.status === 200 && res.type === 'basic' && !res.redirected) {
      var ct = res.headers.get('content-type') || ''
      if (ct.indexOf('text/html') >= 0) {
        var copy = res.clone()
        caches.open(PAGES).then(function (c) { return c.put(key, copy) }).catch(function () { return null })
      }
    }
    return res
  })
  // Mantiene vivo el guardado aunque se responda con la copia por tardanza.
  event.waitUntil(saved.catch(function () { return null }))
  return withTimeout(saved, NAV_TIMEOUT_MS).catch(function () {
    return caches.open(PAGES).then(function (c) { return c.match(key) }).then(function (hit) {
      if (hit) return hit
      // Si la red sí contesta (lenta), esperarla; si no hay red, aviso con acceso al POS.
      return saved.catch(function () { return offlineResponse() })
    })
  })
}

self.addEventListener('fetch', function (event) {
  var req = event.request
  if (req.method !== 'GET') return
  var url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  if (API_READS.indexOf(url.pathname) >= 0) {
    event.respondWith(handleApiRead(event))
    return
  }
  if (url.pathname.indexOf('/api/') === 0 || url.pathname === '/sw.js') return

  if (req.mode === 'navigate') {
    event.respondWith(handleNavigation(event))
    return
  }

  // Datos de navegación de Next (RSC): siempre de la red. Si falla, Next recarga la página
  // completa y entonces responde la copia guardada.
  if (req.headers.get('RSC') === '1' || url.searchParams.has('_rsc')) return

  if (isStatic(url)) {
    event.respondWith(
      caches.open(STATIC).then(function (cache) {
        return cache.match(req).then(function (hit) {
          if (hit) return hit
          return fetch(req).then(function (res) {
            if (res && res.status === 200) cache.put(req, res.clone())
            return res
          })
        })
      })
    )
    return
  }

  // Íconos, imágenes, manifest y demás: copia guardada al instante y se actualiza por detrás.
  event.respondWith(
    caches.open(ASSETS).then(function (cache) {
      return cache.match(req).then(function (hit) {
        var net = fetch(req).then(function (res) {
          if (res && res.status === 200 && res.type === 'basic') cache.put(req, res.clone())
          return res
        })
        if (hit) { net.catch(function () { return null }); return hit }
        return net
      })
    })
  )
})
