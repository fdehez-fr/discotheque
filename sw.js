// Garde l'appli et les pochettes en cache pour qu'elle s'ouvre même sans réseau (en magasin, par exemple).
const SHELL = "disco-shell-v1";
const IMAGES = "disco-images-v1";
const FILES = ["./", "index.html", "styles.css", "app.js", "config.js", "seed.json", "manifest.webmanifest",
  "vendor/supabase.js", "vendor/zxing.min.js", "icons/icon-192.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== IMAGES).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const isImage = req.destination === "image" || /\/covers\/|coverartarchive\.org|archive\.org|\/storage\/v1\/object\/public\//.test(url.href);
  if (isImage) {
    // pochettes : cache d'abord
    e.respondWith(caches.open(IMAGES).then(async c => {
      const hit = await c.match(req);
      if (hit) return hit;
      try { const res = await fetch(req); if (res.ok || res.type === "opaque") c.put(req, res.clone()); return res; }
      catch { return hit || Response.error(); }
    }));
    return;
  }
  if (url.origin === location.origin) {
    // fichiers de l'appli : réseau d'abord, cache si hors ligne
    e.respondWith(fetch(req).then(res => { const copy = res.clone(); caches.open(SHELL).then(c => c.put(req, copy)); return res; })
      .catch(() => caches.match(req).then(r => r || caches.match("index.html"))));
  }
  // MusicBrainz et Supabase : toujours en direct
});
