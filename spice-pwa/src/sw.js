// Spice service worker: caches the whole app on install, then serves it from the cache, so it opens and runs
// offline and never fetches its own code again until a new version is installed. The app looks for a new version
// itself (src/update.ts: version.json, which is never cached). Requests to the sync server always go to the
// network. (Filled in by vite.config.ts at build time.)
const VERSION = '__VERSION__'
const FILES = __FILES__
const CACHE = 'spice-' + VERSION
// Hosts often send `Vary: Origin`, and script requests carry an Origin header the cached copies didn't: match on the
// URL alone, or every lookup would miss and go to the network.
const MATCH = { ignoreSearch: true, ignoreVary: true }

self.addEventListener('install', (event) => {
  // `reload` skips the browser's HTTP cache, so a new version gets new files. A new version then waits: the
  // running page keeps using the old cache until the app sees the new version and asks for it (below), so a
  // page is never left half old, half new.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))))
})

self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting()
})

// On switching to a new version, keep the previous version's cache too: a page still running the old version
// (or half way through loading it) must be able to finish. Anything older than that goes.
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const meta = await caches.open('spice-meta')
    const prev = await (await meta.match('current'))?.text()
    const keep = new Set([CACHE, 'spice-meta', prev].filter(Boolean))
    for (const k of await caches.keys()) if (k.startsWith('spice-') && !keep.has(k)) await caches.delete(k)
    if (prev !== CACHE) await meta.put('current', new Response(CACHE))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    // The version check always asks the host.
    if (url.pathname.endsWith('/version.json')) return fetch(req, { cache: 'no-store' })
    // Page loads (including ?server=…&code=… invite links) get the cached app.
    if (req.mode === 'navigate') return (await cache.match('index.html', MATCH)) ?? fetch(req)
    // This version's file, else the previous version's (for a page still running it), else the network.
    const hit = (await cache.match(req, MATCH)) ?? (await caches.match(req, MATCH))
    return hit ?? fetch(req)
  })())
})
