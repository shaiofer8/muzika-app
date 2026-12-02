// service-worker.js -- offline-first cache for the PWA/TWA wrapper (MZ-204 hardening).
// Rules: (1) only caches whose name starts with CACHE_PREFIX belong to Muzika;
// (2) the shell is installed atomically into ONE versioned cache - a partial install
// fails and leaves the previous worker + cache untouched; (3) a new worker waits until
// the old pages are closed (no skipWaiting/claim), so a page never mixes JS versions;
// (4) only same-origin GETs for the shell and songs/<lang>.js are handled - media,
// analytics, ranges and any other cross-origin traffic go straight to the network.
const CACHE_PREFIX = "muzika-app-";
const CACHE_NAME = "muzika-app-v38"; // the single shell-version reference (must start with CACHE_PREFIX)
const APP_SHELL = [
  "/",
  "/index.html",
  "/style.css",
  "/i18n.js",
  "/lang.js",
  "/app.js",
  "/musicProvider.js",
  "/challenge.js",
  "/shuffleEngine.js",
  "/analytics.js",
  "/score.js",
  "/share.js",
  "/songs/he.js",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];
// Lazy language packs: cached only after the player actually opened that language
// (at most one file per supported language, never bulk-precached).
const SONG_PACK = /^\/songs\/[a-z]{2}\.js$/;

function offlineResponse() {
  return new Response("Offline - the app could not be loaded. Reconnect and reload.", {
    status: 503,
    statusText: "Offline",
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function installShell() {
  return caches.open(CACHE_NAME).then((cache) =>
    Promise.all(
      APP_SHELL.map((url) =>
        fetch(new Request(url, { cache: "reload" })).then((res) => {
          if (!res || !res.ok) throw new Error("shell fetch failed: " + url);
          return cache.put(url, res);
        })
      )
    ).catch((err) =>
      // all-or-nothing: never leave a half-filled cache that activation could trust
      caches.delete(CACHE_NAME).then(() => { throw err; })
    )
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(installShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.indexOf(CACHE_PREFIX) === 0 && k !== CACHE_NAME) // never touch unrelated caches
          .map((k) => caches.delete(k))
      )
    )
  );
});

function handleNavigation(request) {
  return caches.open(CACHE_NAME).then((cache) =>
    cache.match(request, { ignoreSearch: true })
      .then((hit) => hit || cache.match("/index.html"))
      .then((hit) => hit || fetch(request))
  ).catch(() => offlineResponse());
}

function handleAsset(request, url) {
  return caches.open(CACHE_NAME).then((cache) =>
    cache.match(request).then((hit) => {
      if (hit) return hit;
      return fetch(request).then((res) => {
        if (res && res.ok && res.type !== "opaque" && SONG_PACK.test(url.pathname)) {
          cache.put(request, res.clone());
        }
        return res;
      });
    })
  ).catch(() => offlineResponse());
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.get("range")) return; // media / partial content: never from the shell cache
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // YouTube, analytics, fonts, ...
  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (APP_SHELL.indexOf(url.pathname) === -1 && !SONG_PACK.test(url.pathname)) return;
  event.respondWith(handleAsset(request, url));
});
