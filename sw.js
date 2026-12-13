// ホーム画面に追加したアプリ用。いつもネットにある新しいファイルを先に使い、つながらないときだけ前に読んだファイルを使う。
// 地図や経路など、ほかのサイトへの通信には手を出さない。
const CACHE = 'gentsuki';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.searchParams.has('check')) return;
  e.respondWith(fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }))
    .then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); } return res; })
    .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || Response.error())));
});
