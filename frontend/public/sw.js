// Averato Messenger's service worker: the app's own files for starting
// offline. Never caches /api or /ws (live, personal, encrypted data).
const CACHE = 'averato-messenger-v11'
// Maps saved for offline use, kept across app updates: the world map's pieces around
// places the person chose ("Save the map around me"), and the Varna map earlier versions saved.
const MAPS = 'averato-maps'
const VARNA = '/maps/varna.pmtiles'
const PIECED = ['/maps/world.pmtiles', '/maps/bulgaria.pmtiles']     // read in pieces; kept while saving an area
let saving = 0                       // while the page saves an area, the pieces read are kept
let varna = null
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/manifest.webmanifest', '/brand/mark-256.png', '/brand/logo-horizontal-white.png']))) })
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== MAPS).map((k) => caches.delete(k)))).then(() => self.clients.claim())))

// The saved Varna map, read in pieces (HTTP ranges) as the map asks.
async function savedVarna(req) {
  if (!varna) { const hit = await (await caches.open(MAPS)).match(VARNA); if (!hit) return fetch(req); varna = await hit.arrayBuffer() }
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') ?? '')
  if (!m) return new Response(varna, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(varna.byteLength) } })
  const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : varna.byteLength - 1, varna.byteLength - 1)
  return new Response(varna.slice(from, to + 1), { status: 206, headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${from}-${to}/${varna.byteLength}`, 'Content-Length': String(to - from + 1) } })
}
self.addEventListener('message', (e) => {
  if (e.data === 'maps-changed') varna = null
  if (e.data?.maps === 'save-start') saving++
  if (e.data?.maps === 'save-end') saving = Math.max(0, saving - 1)
})
// The world map, read in pieces (HTTP ranges): from the network; a piece read while saving
// is kept (the Cache API won't hold a 206, so it is kept as a 200 with its range noted).
// Without a connection, the kept piece for the same range.
const pieceKey = (req) => `${new URL(req.url).pathname}?range=${encodeURIComponent(req.headers.get('range') ?? 'all')}`
const KEEP = ['content-range', 'etag', 'content-type', 'last-modified']
async function worldPiece(req) {
  const key = pieceKey(req)
  try {
    const r = await fetch(req)
    if (saving && (r.status === 206 || r.status === 200)) {
      const h = { 'x-status': String(r.status) }
      for (const k of KEEP) { const v = r.headers.get(k); if (v) h[k] = v }
      caches.open(MAPS).then(async (c) => c.put(key, new Response(await r.clone().arrayBuffer(), { status: 200, headers: h }))).catch(() => {})
    }
    return r
  } catch {
    const hit = await (await caches.open(MAPS)).match(key)
    if (!hit) return new Response('', { status: 504 })
    const h = {}
    for (const k of KEEP) { const v = hit.headers.get(k); if (v) h[k] = v }
    return new Response(await hit.arrayBuffer(), { status: Number(hit.headers.get('x-status')) || 206, headers: h })
  }
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api') || u.pathname.startsWith('/ws')) return
  if (u.pathname === VARNA) { e.respondWith(savedVarna(e.request)); return }
  if (PIECED.includes(u.pathname)) { e.respondWith(worldPiece(e.request)); return }
  if (u.pathname.startsWith('/maps/')) return          // read in pieces from the network, never cached here
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)) }
    return r
  }).catch(() => caches.match(e.request).then((m) => m ?? caches.match('/'))))
})

// Notifications when the app is closed (the server's apm_push). They are
// empty: no sender, no content, not even whether it is a call or a message
// (the server does not know who it is waking). Messages and calls come phone
// to phone once the app is open. Tapping it opens the app.
const NOTICE = { bg: 'Някой ви търси: отворете приложението.', ru: 'Кто-то пытается с вами связаться: откройте приложение.',
                 de: 'Jemand versucht, Sie zu erreichen: Öffnen Sie die App.', ro: 'Cineva încearcă să vă contacteze: deschideți aplicația.' }[(self.navigator?.language ?? '').slice(0, 2)]
self.addEventListener('push', (e) => {
  e.waitUntil(self.registration.showNotification('Averato Messenger', {
    body: NOTICE ?? 'Someone is trying to reach you: open the app.',
    tag: 'averato', renotify: true, icon: '/brand/mark-256.png', badge: '/brand/favicon-64.png', data: { url: '/' }, vibrate: [200, 100, 200],
  }))
})
self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const open = cs.find((c) => new URL(c.url).origin === location.origin)
    return open ? open.focus() : self.clients.openWindow(e.notification.data?.url ?? '/')
  }))
})
