/* Marifet Yurdu Defterler – web sürümü önbelleği.
   Sayfa ve kod her açılışta önce internetten alınır (güncellemeler hemen gelir);
   internet yoksa son kaydedilen sürüm açılır. Öğrenci verileri burada tutulmaz. */
const CACHE = "marifet-web-v1";
const CORE = ["./", "index.html", "native.js", "logo.png", "manifest.webmanifest", "icon-192.png",
  "lib/html2canvas.min.js", "lib/jspdf.umd.min.js", "lib/xlsx.full.min.js"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;
  const isLib = u.pathname.includes("/lib/") || /\.png$/.test(u.pathname);
  if (isLib) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(res => {
      const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return res; })));
    return;
  }
  e.respondWith(fetch(e.request, { cache: "no-store" }).then(res => {
    if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); }
    return res;
  }).catch(() => caches.match(e.request).then(r => r || caches.match("index.html"))));
});
