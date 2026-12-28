/* Service worker: guarda la app en el dispositivo para que abra sin internet.
 * IMPORTANTE: cada vez que cambies cualquier archivo de la app, sube VERSION.
 * Así el iPhone descarga la versión nueva (se aplica la próxima vez que abras la app).
 * Las llamadas a la API (script.google.com) nunca pasan por aquí: van siempre a la red.
 */
const VERSION = '4.0.0';
const CACHE = 'finanzas-' + VERSION;
const ARCHIVOS = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/api.js',
  'js/cola.js',
  'js/resumen.js',
  'js/movimientos.js',
  'js/plan.js',
  'js/mes.js',
  'js/carga.js',
  'js/almacen.js',
  'js/formato.js',
  'manifest.webmanifest',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(ARCHIVOS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((c) => c.startsWith('finanzas-') && c !== CACHE).map((c) => caches.delete(c))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  if (pedido.method !== 'GET' || new URL(pedido.url).origin !== self.location.origin) return;
  if (pedido.mode === 'navigate') {
    evento.respondWith(caches.match('index.html').then((r) => r || fetch(pedido)));
    return;
  }
  evento.respondWith(caches.match(pedido, { ignoreSearch: true }).then((r) => r || fetch(pedido)));
});
