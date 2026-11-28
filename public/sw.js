// Service worker: lets the app open without internet (showing the last plans it saw)
// and shows notifications when a plan is added or a reminder is due.
const CACHE = 'pp-v8';
const SHELL = [
  '/', '/index.html', '/css/app.css', '/js/app.js', '/js/icons.js', '/js/voice.js', '/js/recorder-worklet.js',
  '/js/shared/dates.js', '/js/shared/recur.js', '/js/shared/format.js',
  '/icons/icon-192.png', '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  // Live data always comes from the network.
  if (url.origin === location.origin && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/cal/') || url.pathname.startsWith('/google/'))) return;
  // App files and fonts: use the network when possible, fall back to the saved copy.
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok && (url.origin === location.origin || url.hostname.endsWith('gstatic.com') || url.hostname.endsWith('googleapis.com'))) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/') : undefined)))
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'Punjani Planner', body: event.data && event.data.text() }; }
  const payload = data.notification || data;
  event.waitUntil(self.registration.showNotification(payload.title || 'Punjani Planner', {
    body: payload.body || '',
    icon: payload.icon || '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: payload.url || data.url || '/' },
    vibrate: [200, 100, 200]
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.location.origin)) {
          client.navigate(target);
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
