// service-worker.js -- offline-first cache for the PWA/TWA wrapper (MZ-204 hardening).
// Rules: (1) only caches whose name starts with CACHE_PREFIX belong to Muzika;
// (2) the shell is installed atomically into ONE versioned cache - a partial install
// fails and leaves the previous worker + cache untouched; (3) a new worker waits until
// the old pages are closed (no skipWaiting/claim), so a page never mixes JS versions;
// (4) only same-origin GETs for the shell and songs/<lang>.js are handled - media,
// analytics, ranges and any other cross-origin traffic go straight to the network.
const CACHE_PREFIX = "muzika-app-";
const CACHE_NAME = "muzika-app-v47"; // the single shell-version reference (must start with CACHE_PREFIX)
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
  "/gameModes.js",
  "/gameModesAdapter.js",
  "/eventPacks.js",
  "/sessionStore.js",
  "/gameFinale.js",
  "/gameFinale.css",
  "/share.js",
  "/songs/he.js",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
];
// Lazy language packs: cached only after the player actually opened that language
// (at most one file per supported language, never bulk-precached).
const SUPPORTED_LANGS = ["he", "en", "ar", "de", "es", "fr", "hi", "it", "ja", "ko", "pt", "ru", "tr", "vi", "zh"];
const SONG_PACKS = new Set(SUPPORTED_LANGS.map((lang) => "/songs/" + lang + ".js"));
const APP_NAVIGATION = new Set(["/", "/index.html"]);

// STABLE-KEY POLICY (MZ-222). Cache keys for the shell and language packs are ALWAYS
// origin + pathname, never the raw request URL, so a query string can neither miss the
// version-matched shell nor create extra entries (one entry per supported language path).
//  - harmless cache-busting query (only v/ver/version/cb/t/ts/_ with a short token value):
//    ignored for the key; the canonical entry is served.
//  - any other query on a SHELL file: rejected (400) - never fetched from the network, so an
//    older controlled client can never pull a shell from a newer/mismatched deploy.
//  - any other query on a language pack: passed straight to the network, never cached.
//  - a shell miss means the cache is damaged: it is discarded and rebuilt, and until then the shell
//    comes from the network (never a mix of old cache and new network). Offline it fails closed (503).
//  - only app entry navigations are intercepted; preserve their original query URL.
//  - paths outside the shell/supported packs, non-GET, Range and cross-origin are not intercepted.
const HARMLESS_QUERY_KEYS = ["v", "ver", "version", "cb", "t", "ts", "_"];
function queryKind(url) {
  if (!url.search) return "none";
  let ok = true;
  url.searchParams.forEach((val, key) => {
    if (HARMLESS_QUERY_KEYS.indexOf(key) === -1 || !/^[A-Za-z0-9._-]{1,32}$/.test(val)) ok = false;
  });
  return ok ? "harmless" : "unknown";
}
function canonicalKey(url) { return url.origin + url.pathname; }

function offlineResponse() {
  return new Response("Offline - the app could not be loaded. Reconnect and reload.", {
    status: 503,
    statusText: "Offline",
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function installShell() {
  return caches.open(CACHE_NAME).then((cache) =>
    Promise.allSettled(
      APP_SHELL.map((url) =>
        Promise.resolve().then(() => fetch(new Request(url, { cache: "reload" }))).then((res) => {
          if (!res || !res.ok) throw new Error("shell fetch failed: " + url);
          return cache.put(url, res);
        })
      )
    ).then((results) => {
      const failure = results.find((result) => result.status === "rejected");
      // Wait until every write has settled before deleting the failed new cache.
      if (failure) return caches.delete(CACHE_NAME).then(() => { throw failure.reason; });
    })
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

// SPEC-offline-shell-recovery: a damaged shell cache (some files evicted, worker still
// registered) used to fail closed forever and show a blank screen. Now the whole damaged
// cache is discarded and rebuilt; until then the shell comes from the network, so a page
// never mixes cached files with network files.
function shellComplete(cache) {
  return Promise.all(APP_SHELL.map((url) => cache.match(url))).then((hits) => hits.every(Boolean));
}

function currentShellState() {
  return caches.keys().then((keys) => {
    if (keys.indexOf(CACHE_NAME) === -1) return "none";
    return caches.open(CACHE_NAME).then((cache) => shellComplete(cache)).then((ok) => (ok ? "complete" : "damaged"));
  });
}

function rebuildShell() {
  return caches.delete(CACHE_NAME).then(() => installShell()).catch(() => { /* next launch retries */ });
}

function handleNavigation(request, event) {
  return currentShellState().then((state) => {
    if (state !== "complete") {
      if (event) event.waitUntil(rebuildShell());
      return fetch(request).catch(() => offlineResponse());
    }
    return caches.open(CACHE_NAME).then((cache) =>
      cache.match(request, { ignoreSearch: true })
        .then((hit) => hit || cache.match("/index.html"))
        .then((hit) => hit || offlineResponse())
    );
  }).catch(() => offlineResponse());
}

function handleAsset(request, url) {
  const isPack = SONG_PACKS.has(url.pathname);
  const isShell = APP_SHELL.indexOf(url.pathname) !== -1;
  const kind = queryKind(url);
  if (kind === "unknown") {
    if (isPack && !isShell) return fetch(request).catch(() => offlineResponse()); // pass through, never cached
    return Promise.resolve(new Response("Bad request", { status: 400, headers: { "Cache-Control": "no-store" } }));
  }
  const key = canonicalKey(url);
  return caches.open(CACHE_NAME).then((cache) =>
    cache.match(key).then((hit) => {
      if (hit) return hit;
      // A shell miss in a complete cache cannot happen; in a missing/damaged cache the page
      // itself came from the network (see handleNavigation), so its shell files do too.
      if (!isPack || isShell) {
        return currentShellState().then((state) =>
          state === "complete" ? offlineResponse() : fetch(new Request(key)).catch(() => offlineResponse())
        );
      }
      return fetch(new Request(key)).then(async (res) => {
        if (res && res.ok && res.type !== "opaque") {
          // Keep the fetch event alive until the cache write settles. Online playback
          // can still use the response if persistence fails; offline will fail honestly.
          try { await cache.put(key, res.clone()); } catch (_) { /* no cached copy promised */ }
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
    if (!APP_NAVIGATION.has(url.pathname)) return;
    event.respondWith(handleNavigation(request, event));
    return;
  }
  if (APP_SHELL.indexOf(url.pathname) === -1 && !SONG_PACKS.has(url.pathname)) return;
  event.respondWith(handleAsset(request, url));
});
