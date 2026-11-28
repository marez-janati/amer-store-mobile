/* =============================================================================
   AMER STORE - service worker
   -----------------------------------------------------------------------------
   L'application doit s'ouvrir sans reseau (le PC ou le tunnel peuvent etre
   indisponibles). On garde donc la coquille en cache et on ne met JAMAIS en
   cache les appels a l'API : les donnees metier vivent dans IndexedDB.
   ============================================================================= */

const VERSION = "amer-mobile-v7";
const SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/app.js",
  "./js/api.js",
  "./js/db.js",
  "./js/scan.js",
  "./js/sync.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // API et images produit : toujours le reseau, jamais de cache.
  if (url.pathname.includes("/m/api/") || url.pathname.includes("/m/img/")) return;
  if (url.origin !== self.location.origin) return;

  // Navigation : reseau d'abord, coquille hors ligne ensuite.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put("./index.html", copy)).catch(() => undefined);
          return response;
        })
        .catch(() => caches.match("./index.html").then((hit) => hit || caches.match("./")))
    );
    return;
  }

  // Fichiers de l'application : cache d'abord, mise a jour en arriere-plan.
  event.respondWith(
    caches.match(request).then((hit) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => hit);
      return hit || network;
    })
  );
});
