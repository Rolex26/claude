const VERSION = 'v1'

const SHELL_CACHE = `medikiosk-shell-${VERSION}`
const ASSET_CACHE = `medikiosk-assets-${VERSION}`
const CURRENT_CACHES = [SHELL_CACHE, ASSET_CACHE]

const OFFLINE_URL = '/offline.html'

const CACHEABLE_PREFIXES = ['/_next/static/', '/icons/', '/audio/']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' })))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('medikiosk-') && !CURRENT_CACHES.includes(name))
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

// Not `response.ok`: an opaque cross-origin response is status 0, and a 206 would
// cache a truncated prompt.
const worthCaching = (response) =>
  response.status === 200 && (response.type === 'basic' || response.type === 'default')

const isCacheableAsset = (pathname) =>
  CACHEABLE_PREFIXES.some((prefix) => pathname.startsWith(prefix))

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // §2: Cache Storage is as persistent as IndexedDB, and all PHI moves through /api/.
  // Not intercepted at all, so the browser behaves as if no worker existed.
  if (url.pathname.startsWith('/api/')) return

  // Navigations are network-only forever: the CSP is nonce-based, so a replayed
  // document carries a stale nonce and every script on it is blocked.
  // An HTTP error is deliberately not treated as offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cached = await caches.match(OFFLINE_URL, { cacheName: SHELL_CACHE })
        return (
          cached ??
          new Response('Offline, and the offline page is missing from the cache.', {
            status: 503,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          })
        )
      }),
    )
    return
  }

  if (!isCacheableAsset(url.pathname)) return

  event.respondWith(
    caches.match(request, { cacheName: ASSET_CACHE }).then(
      (hit) =>
        hit ??
        fetch(request).then((response) => {
          if (worthCaching(response)) {
            const copy = response.clone()
            void caches.open(ASSET_CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        }),
    ),
  )
})
