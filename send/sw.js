// Made by tools/studio/stamp.mjs from studio/sw.template.js; do not edit.
// Every release has its own complete copy of the app. A phone uses one release at
// a time, whole, so it can never mix old and new files or be stuck between them.
const V = 'eb488d53abd6', FILES = ["./","app.js","manifest.webmanifest","icon.png","../studio/app.css","../studio/fonts/fell.woff","../studio/fonts/fell-italic.woff","../studio/ui.js","../studio/line.js","../studio/ink.js","../studio/reel.js","../studio/type.js","../studio/faces.js","../studio/world.js","../studio/sparrow.js","../studio/stories.js","../studio/cards.js","../studio/vendor/jsqr.js","../studio/compose.js","../studio/worker.js","../studio/photo.js","../studio/verses.json","../studio/vendor/pico.js","../studio/vendor/facefinder.bin"], NAME = 'graceframe-send-', NOTE = ["Grace Frame","Something happened at the frame."];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME + V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith(NAME) && k !== NAME + V) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => { const c = await caches.open(NAME + V), hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true }); return hit ?? fetch(e.request); })());
});
// The knock carries no words, so there are none to show on a lock screen.
self.addEventListener('push', e => e.waitUntil(self.registration.showNotification(NOTE[0], { body: NOTE[1], tag: 'frame', icon: 'icon.png' })));
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({ type: 'window' }).then(l => l[0] ? l[0].focus() : self.clients.openWindow('./'))); });
