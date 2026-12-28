/*
 * Keeps the shop page on the computer, so it opens without internet. The build writes the list
 * of files and their version into this file. It never touches /api: invoices have their own place.
 */
const VERSION = '__VERSION__';
const FILES = ['__FILES__'];
const PAGE = '/shop/index.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(FILES)));
});
// A new version waits until every shop window is closed, so the page never changes during a sale.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(names.filter((name) => name !== VERSION).map((name) => caches.delete(name))),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { pathname, origin } = new URL(request.url);
  if (request.method !== 'GET' || origin !== self.location.origin || pathname.startsWith('/api/')) return;
  const wanted = request.mode === 'navigate' ? PAGE : request;
  // Each file name has the version of its content, so a different request header changes nothing.
  event.respondWith(caches.match(wanted, { ignoreVary: true }).then((saved) => saved ?? fetch(request)));
});
