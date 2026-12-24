// Coque de l'application en cache (ouverture instantanée) ; les données passent toujours par le réseau.
const CACHE = 'shell-v4';
const API = 'api-v1';
// Numéro changé à chaque effacement des copies (message « forget » de la page) : une réponse demandée avant n'est plus gardée.
let session = 0;
self.addEventListener('message', (e) => { if (e.data === 'forget') { session++; e.waitUntil(caches.delete(API)); } });
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg']))); });
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== API).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Données : réseau d'abord, dernière réponse en cache si le réseau échoue (lecture hors ligne). Fichiers : cache du navigateur.
  if (url.pathname.startsWith('/api/')) {
    if (/^\/api\/(file|push|auth|token)/.test(url.pathname)) return;
    const asked = session;
    e.respondWith(fetch(e.request).then((r) => { if (r.ok && asked === session) { const copy = r.clone(); caches.open(API).then((c) => { if (asked === session) return c.put(e.request, copy); }); } return r; })
      .catch(async () => (await caches.open(API).then((c) => c.match(e.request))) ?? new Response(JSON.stringify({ error: 'hors ligne' }), { status: 503, headers: { 'content-type': 'application/json' } })));
    return;
  }
  // Page d'accueil : réseau d'abord, pour qu'un déploiement soit vu dès l'ouverture ; le cache ne sert qu'hors ligne.
  if (e.request.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html') {
    e.respondWith(caches.open(CACHE).then((c) => fetch(e.request).then((r) => { if (r.ok) c.put('/', r.clone()); return r; })
      .catch(async () => (await c.match('/')) ?? Response.error())));
    return;
  }
  // Fichiers à nom haché (assets) et icônes : cache d'abord.
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request);
    const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* charge utile absente */ }
  e.waitUntil(self.registration.showNotification(m.title || 'eCampus', {
    body: m.body, tag: m.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: m.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((w) => 'focus' in w);
    return c ? (c.navigate(url), c.focus()) : self.clients.openWindow(url);
  }));
});
