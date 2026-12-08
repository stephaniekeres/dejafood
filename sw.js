// Deixa o app abrir mesmo sem internet.
// Estratégia: tenta a internet primeiro (para pegar a versão nova) e,
// se não der, usa a cópia guardada. Arquivos do Google não passam por aqui.
const CACHE = 'dejafood-v7';
const FILES = [
  './', 'index.html', 'css/style.css?v=7', 'js/app.js?v=7', 'js/store.js', 'js/maps.js',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/dejafood-titulo.png', 'icons/icon-192.png', 'icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))),
  );
});
