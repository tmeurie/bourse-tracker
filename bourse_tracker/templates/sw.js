/* Service worker de Bourse Tracker : l'interface s'ouvre hors ligne avec les derniers cours consultés. */
const SHELL = "bt-shell-v1", DATA = "bt-data-v1";
const FILES = ["/", "/static/app.js", "/static/charts.js", "/static/base.css", "/icon.svg", "/manifest.webmanifest"];

self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => ![SHELL, DATA].includes(k)).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    // Réseau d'abord ; en cas d'échec, dernière réponse connue (cours et configuration seulement)
    if (!["/api/prices", "/api/config"].includes(url.pathname)) return;
    e.respondWith(fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(DATA).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then(hit => hit || new Response(
      JSON.stringify({ error: "Hors ligne et aucune donnée en cache." }), { status: 503, headers: { "Content-Type": "application/json" } }))));
    return;
  }
  // Interface : réseau d'abord pour rester à jour, cache en secours
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || caches.match("/"))));
});
