/* ============================================================
   Little Things — Offline App-Shell Service Worker
   Caches ONLY public static app files. NEVER caches Supabase
   API calls, OAuth redirects, or any private user data.
   ============================================================ */

const CACHE_NAME = "little-things-shell-v3";
const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./privacy.html",
  "./manifest.webmanifest",
  "./styles/styles.css",
  "./js/config.js",
  "./js/assets.js",
  "./js/offline-queue.js",
  "./js/supabase-client.js",
  "./js/db.js",
  "./js/backup.js",
  "./js/app.js",
  "./assets/icons/logo-mark.svg",
  "./assets/icons/icon-180.png",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-512-maskable.png",
  "./assets/botanicals/botanical-corner.svg",
  "./assets/botanicals/botanical-divider.svg",
  "./assets/botanicals/pressed-leaf.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith("little-things-shell-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // NEVER cache external origins (Supabase, Google OAuth, CDNs) or auth callbacks
  if (url.origin !== self.location.origin) return;
  if (url.search.includes("code=") || url.hash.includes("access_token=")) return;

  // Network-first for HTML & config so app updates and OAuth redirects stay fresh
  if (req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/config.js")) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
    );
    return;
  }

  // Cache-first with background refresh for static CSS/JS/SVG/PNG assets
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
